import type { EditorState } from "lexical";

import {
  compileCanvasPrimitiveDisplayList,
  compileCanvasTargetBackground,
  compileCanvasTargetDisplayList,
  compileParagraphRasterDisplayList,
} from "@soeditor/render-kernel";
import type {
  LayoutRect,
  CanvasTargetDisplayList,
} from "@soeditor/render-kernel";
import { createCanvasKitGraphicsProvider } from "@soeditor/canvaskit";
import type {
  CanvasDocumentProjection,
  CanvasGraphicsProvider,
  DocumentLayout,
  FlowLayoutArtifact,
} from "@soeditor/surface-canvas/testing";
import {
  measureCanvasParityRegionRasterDiagnosticsForTest,
  parseCanvasParityOpaqueHexBackgroundForTest,
  type CanvasParityInkSummary,
} from "./parity-metrics.js";

export const CANVAS_PARITY_PROFILE_ID = "soeditor-render-kernel-parity-v1";
export const CANVAS_PARITY_CANVASKIT_VERSION = "0.42.0";
export const CANVAS_PARITY_FONT_FAMILY = "Soeditor Roboto Fixture";
export const CANVAS_PARITY_FONT_ID = "fontsource-roboto-latin-400";
export const CANVAS_PARITY_FONT_ASSET =
  "@fontsource/roboto@5.3.0/files/roboto-latin-400-normal.woff";
export const CANVAS_PARITY_FONT_SHA256 =
  "6cff12116b83321230347db75d0721e70c27c6ec69eccca93ca4b1556eaaf67f";

/**
 * Pinned CJK fallback face for the mixed-script line-metric conformance.
 *
 * This is a separate, additive fixture domain: it never participates in the
 * frozen `CANVAS_PARITY_ENVIRONMENT` screenshots/snapshots. It verifies the
 * stable-primary recipe contract — a Latin/CJK mix must not change line boxes
 * relative to the primary-font baseline — in real browsers.
 */
export const CANVAS_PARITY_MIXED_SCRIPT_FONT_ID = "fontsource-noto-sans-sc-400";
export const CANVAS_PARITY_MIXED_SCRIPT_FONT_FAMILY =
  "Soeditor Noto Sans SC Fixture";
export const CANVAS_PARITY_MIXED_SCRIPT_FONT_ASSET =
  "@fontsource/noto-sans-sc@5.3.0/files/noto-sans-sc-chinese-simplified-400-normal.woff";
export const CANVAS_PARITY_MIXED_SCRIPT_FONT_SHA256 =
  "dc20a86875ff056a6332c353bc9a82d199bb2e5aae1d444f912c1fbff783bfa5";
export const CANVAS_PARITY_MIXED_SCRIPT_FONT = Object.freeze({
  id: CANVAS_PARITY_MIXED_SCRIPT_FONT_ID,
  family: CANVAS_PARITY_MIXED_SCRIPT_FONT_FAMILY,
  asset: CANVAS_PARITY_MIXED_SCRIPT_FONT_ASSET,
  sha256: CANVAS_PARITY_MIXED_SCRIPT_FONT_SHA256,
  weight: 400,
});

export interface CanvasParityEnvironment {
  readonly profileId: typeof CANVAS_PARITY_PROFILE_ID;
  readonly canvasKitVersion: typeof CANVAS_PARITY_CANVASKIT_VERSION;
  readonly font: Readonly<{
    readonly id: typeof CANVAS_PARITY_FONT_ID;
    readonly family: typeof CANVAS_PARITY_FONT_FAMILY;
    readonly asset: typeof CANVAS_PARITY_FONT_ASSET;
    readonly sha256: typeof CANVAS_PARITY_FONT_SHA256;
    readonly weight: 400;
  }>;
  /** Browser test viewport. Vitest Browser must use this exact size. */
  readonly viewport: Readonly<{
    readonly width: 800;
    readonly height: 600;
  }>;
  /** Element-local Surface viewport captured by the visual baseline. */
  readonly surface: Readonly<{
    readonly width: 640;
    readonly height: 360;
    readonly padding: 16;
  }>;
  readonly dpr: 1;
  readonly zoom: 1;
  readonly geometryPrecision: 4;
  /** Reproducible measurement inputs; these values are not acceptance gates. */
  readonly rasterDiagnostics: Readonly<{
    readonly channelDelta: 25;
    readonly inkThreshold: 8;
    readonly neighborhoodRadius: 2;
  }>;
  readonly theme: Readonly<{
    readonly colorScheme: "light";
    readonly background: "#ffffff";
    readonly textColor: "#111827";
    readonly selectionColor: "rgba(37, 99, 235, 0.24)";
    readonly fontSize: 16;
    readonly lineHeight: 24;
    readonly cssVariables: Readonly<Record<`--${string}`, string>>;
  }>;
  readonly screenshot: CanvasParityScreenshotOptions;
}

export interface CanvasParityScreenshotOptions {
  readonly comparatorName: "pixelmatch";
  readonly comparatorOptions: Readonly<{
    readonly allowedMismatchedPixelRatio: 0.005;
    readonly threshold: 0.1;
    readonly includeAA: false;
  }>;
  readonly screenshotOptions: Readonly<{
    readonly animations: "disabled";
    readonly caret: "hide";
    readonly scale: "css";
  }>;
  readonly timeout: 5_000;
}

const DEFAULT_PARITY_THEME_VARIABLES = Object.freeze({
  "--soeditor-parity-background": "#ffffff",
  "--soeditor-parity-selection": "rgba(37, 99, 235, 0.24)",
  "--soeditor-parity-text": "#111827",
}) satisfies Readonly<Record<`--${string}`, string>>;

export const CANVAS_PARITY_SCREENSHOT_OPTIONS =
  Object.freeze<CanvasParityScreenshotOptions>({
    comparatorName: "pixelmatch",
    comparatorOptions: Object.freeze({
      allowedMismatchedPixelRatio: 0.005,
      threshold: 0.1,
      includeAA: false,
    }),
    screenshotOptions: Object.freeze({
      animations: "disabled",
      caret: "hide",
      scale: "css",
    }),
    timeout: 5_000,
  });

export const CANVAS_PARITY_ENVIRONMENT = Object.freeze<CanvasParityEnvironment>(
  {
    profileId: CANVAS_PARITY_PROFILE_ID,
    canvasKitVersion: CANVAS_PARITY_CANVASKIT_VERSION,
    font: Object.freeze({
      id: CANVAS_PARITY_FONT_ID,
      family: CANVAS_PARITY_FONT_FAMILY,
      asset: CANVAS_PARITY_FONT_ASSET,
      sha256: CANVAS_PARITY_FONT_SHA256,
      weight: 400,
    }),
    viewport: Object.freeze({ width: 800, height: 600 }),
    surface: Object.freeze({ width: 640, height: 360, padding: 16 }),
    dpr: 1,
    zoom: 1,
    geometryPrecision: 4,
    rasterDiagnostics: Object.freeze({
      channelDelta: 25,
      inkThreshold: 8,
      neighborhoodRadius: 2,
    }),
    theme: Object.freeze({
      colorScheme: "light",
      background: "#ffffff",
      textColor: "#111827",
      selectionColor: "rgba(37, 99, 235, 0.24)",
      fontSize: 16,
      lineHeight: 24,
      cssVariables: DEFAULT_PARITY_THEME_VARIABLES,
    }),
    screenshot: CANVAS_PARITY_SCREENSHOT_OPTIONS,
  },
);

export type CanvasParitySnapshotValue =
  | null
  | boolean
  | number
  | string
  | readonly CanvasParitySnapshotValue[]
  | Readonly<{ readonly [key: string]: CanvasParitySnapshotValue }>;

export interface CanvasParitySnapshot {
  readonly environment: CanvasParitySnapshotValue;
  readonly semantic: CanvasParitySnapshotValue;
  readonly projection: CanvasParitySnapshotValue;
  readonly layout: CanvasParitySnapshotValue;
  readonly displayList: CanvasParitySnapshotValue;
}

export interface CanvasParitySnapshotInput {
  readonly editorState: EditorState;
  readonly projection: CanvasDocumentProjection;
  readonly layout: DocumentLayout | FlowLayoutArtifact;
  readonly environment?: CanvasParityEnvironment;
}

export interface CanvasKitParityGraphicsProviderInput {
  readonly fontBytes: ArrayBuffer | Uint8Array;
  /** Optional pinned Noto Sans SC domain for CJK/IME conformance. */
  readonly mixedScriptFontBytes?: ArrayBuffer | Uint8Array;
  /** Bundler-resolved URL for canvaskit-wasm/bin/canvaskit.wasm. */
  readonly canvasKitWasmUrl: string;
}

export interface CanvasParityBrowserFixture {
  readonly kind: "dom" | "canvas";
  readonly stage: HTMLElement;
  readonly host: HTMLDivElement;
  readonly environment: CanvasParityEnvironment;
  readonly screenshotOptions: CanvasParityScreenshotOptions;
  dispose(): void;
}

export interface CanvasParityPixelData {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

export interface CanvasParityInkBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface CanvasSurfaceRasterDiagnostics {
  readonly domInk: CanvasParityInkBounds | null;
  readonly canvasInk: CanvasParityInkBounds | null;
  /** Exact-coordinate whole-surface mismatch remains diagnostic. */
  readonly mismatchedPixelRatio: number;
  readonly weightedInkMassDelta: number | null;
  readonly binaryPixelCountDelta: number | null;
  readonly weightedCentroidDelta: number | null;
  readonly weightedSpreadDelta: number | null;
  readonly inkPositionDelta: number | null;
  readonly inkSizeDelta: number | null;
  readonly inkShapeMismatch: number;
  /** Exact-coordinate active mismatch; no acceptance decision is implied. */
  readonly exactActivePixelMismatch: number;
  readonly neighborhoodActivePixelMismatch: number;
}

export interface CreateCanvasParityBrowserFixtureOptions {
  readonly ownerDocument: Document;
  readonly kind: CanvasParityBrowserFixture["kind"];
  /**
   * Bundler-resolved URL for the exact parity font. When supplied, the helper
   * installs it into the DOM FontFaceSet before returning.
   */
  readonly fontUrl?: string;
  readonly environment?: CanvasParityEnvironment;
}

/**
 * Create the fixed CanvasKit/font domain used by browser parity fixtures.
 *
 * The caller owns the returned provider and must dispose it. Font bytes are
 * verified before CanvasKit initialization so a package-manager or fixture
 * drift fails explicitly instead of silently changing layout.
 */
export async function createCanvasKitParityGraphicsProviderForTest(
  input: CanvasKitParityGraphicsProviderInput,
): Promise<CanvasGraphicsProvider> {
  if (typeof input.canvasKitWasmUrl !== "string" || !input.canvasKitWasmUrl) {
    throw new TypeError("Canvas parity CanvasKit WASM URL must be non-empty");
  }
  const bytes =
    input.fontBytes instanceof Uint8Array
      ? input.fontBytes.slice()
      : new Uint8Array(input.fontBytes.slice(0));
  const mixedBytes =
    input.mixedScriptFontBytes === undefined
      ? undefined
      : input.mixedScriptFontBytes instanceof Uint8Array
        ? input.mixedScriptFontBytes.slice()
        : new Uint8Array(input.mixedScriptFontBytes.slice(0));
  const actualSha256 = await sha256Hex(bytes);
  if (actualSha256 !== CANVAS_PARITY_FONT_SHA256) {
    throw new Error(
      `Canvas parity font mismatch: expected ${CANVAS_PARITY_FONT_SHA256}, received ${actualSha256}`,
    );
  }
  if (
    mixedBytes !== undefined &&
    (await sha256Hex(mixedBytes)) !== CANVAS_PARITY_MIXED_SCRIPT_FONT_SHA256
  ) {
    throw new Error("Canvas parity mixed-script font mismatch");
  }
  return createCanvasKitGraphicsProvider({
    locateFile(file) {
      return file.endsWith(".wasm") ? input.canvasKitWasmUrl : file;
    },
    fonts: Object.freeze([
      Object.freeze({
        id: CANVAS_PARITY_FONT_ID,
        family: CANVAS_PARITY_FONT_FAMILY,
        bytes,
        style: Object.freeze({ weight: 400 }),
      }),
      ...(mixedBytes === undefined
        ? []
        : [
            Object.freeze({
              id: CANVAS_PARITY_MIXED_SCRIPT_FONT_ID,
              family: CANVAS_PARITY_MIXED_SCRIPT_FONT_FAMILY,
              bytes: mixedBytes,
              style: Object.freeze({ weight: 400 }),
            }),
          ]),
    ]),
  });
}

/** Stable semantic-only snapshot. No DOM or Canvas state is consulted. */
export function snapshotLexicalEditorStateForParityTest(
  editorState: EditorState,
  environment: CanvasParityEnvironment = CANVAS_PARITY_ENVIRONMENT,
): CanvasParitySnapshotValue {
  return stableSnapshotValue(editorState.toJSON(), {
    precision: environment.geometryPrecision,
    identities: new Map(),
  });
}

/** Stable product projection snapshot with volatile Lexical keys canonicalized. */
export function snapshotCanvasProjectionForParityTest(
  projection: CanvasDocumentProjection,
  environment: CanvasParityEnvironment = CANVAS_PARITY_ENVIRONMENT,
): CanvasParitySnapshotValue {
  const identities = collectParityIdentities(projection);
  return stableSnapshotValue(projection, {
    precision: environment.geometryPrecision,
    identities,
  });
}

/** Stable flow/document layout snapshot, including paragraph geometry. */
export function snapshotCanvasLayoutForParityTest(
  layout: DocumentLayout | FlowLayoutArtifact,
  options: {
    readonly projection?: CanvasDocumentProjection;
    readonly environment?: CanvasParityEnvironment;
  } = {},
): CanvasParitySnapshotValue {
  const environment = options.environment ?? CANVAS_PARITY_ENVIRONMENT;
  const identities = collectParityIdentities(options.projection, layout);
  return stableSnapshotValue(layout, {
    precision: environment.geometryPrecision,
    identities,
  });
}

/**
 * Compile and snapshot the same four-pass target contract used by production.
 *
 * Only the resulting plain-data snapshot is exposed. Product tests cannot
 * forge or execute Core's internal validated display-list objects.
 */
export function snapshotCanvasDisplayListForParityTest(
  layout: DocumentLayout | FlowLayoutArtifact,
  options: {
    readonly projection?: CanvasDocumentProjection;
    readonly environment?: CanvasParityEnvironment;
  } = {},
): CanvasParitySnapshotValue {
  const environment = options.environment ?? CANVAS_PARITY_ENVIRONMENT;
  const displayList = compileParityTargetDisplayList(layout, environment);
  const identities = collectParityIdentities(
    options.projection,
    layout,
    displayList,
  );
  return stableSnapshotValue(displayList, {
    precision: environment.geometryPrecision,
    identities,
  });
}

/** Produce semantic, projection, layout and display-list baselines atomically. */
export function createCanvasParitySnapshotForTest(
  input: CanvasParitySnapshotInput,
): CanvasParitySnapshot {
  const environment = input.environment ?? CANVAS_PARITY_ENVIRONMENT;
  const displayList = compileParityTargetDisplayList(input.layout, environment);
  const identities = collectParityIdentities(
    input.projection,
    input.layout,
    displayList,
  );
  const snapshotOptions = {
    precision: environment.geometryPrecision,
    identities,
  };
  return Object.freeze({
    environment: stableSnapshotValue(environment, snapshotOptions),
    semantic: stableSnapshotValue(input.editorState.toJSON(), {
      precision: environment.geometryPrecision,
      identities: new Map(),
    }),
    projection: stableSnapshotValue(input.projection, snapshotOptions),
    layout: stableSnapshotValue(input.layout, snapshotOptions),
    displayList: stableSnapshotValue(displayList, snapshotOptions),
  });
}

/**
 * Prepare one exact-size browser screenshot host.
 *
 * This helper owns only its stage and optional FontFace registration. Product
 * tests still create the editor and attach the DOM or Canvas Surface.
 */
export async function createCanvasParityBrowserFixtureForTest(
  options: CreateCanvasParityBrowserFixtureOptions,
): Promise<CanvasParityBrowserFixture> {
  const environment = options.environment ?? CANVAS_PARITY_ENVIRONMENT;
  assertParityEnvironment(environment);
  const ownerDocument = options.ownerDocument;
  const ownerWindow = ownerDocument.defaultView;
  if (ownerWindow === null) {
    throw new Error("Canvas parity browser fixture requires a live Window");
  }
  assertCanvasParityBrowserEnvironmentForTest(ownerWindow, environment);

  let fontFace: FontFace | null = null;
  if (options.fontUrl !== undefined) {
    if (typeof FontFace === "undefined" || ownerDocument.fonts === undefined) {
      throw new Error(
        "Canvas parity browser fixture requires the FontFace API",
      );
    }
    fontFace = new FontFace(
      CANVAS_PARITY_FONT_FAMILY,
      `url(${JSON.stringify(options.fontUrl)})`,
      { weight: "400", style: "normal" },
    );
    await fontFace.load();
    ownerDocument.fonts.add(fontFace);
  }

  const stage = ownerDocument.createElement("section");
  stage.dataset.soeditorParityProfile = environment.profileId;
  stage.dataset.soeditorParityKind = options.kind;
  stage.style.boxSizing = "border-box";
  stage.style.width = `${environment.surface.width}px`;
  stage.style.height = `${environment.surface.height}px`;
  stage.style.overflow = "hidden";
  stage.style.colorScheme = environment.theme.colorScheme;
  stage.style.background = environment.theme.background;
  stage.style.color = environment.theme.textColor;
  stage.style.fontFamily = JSON.stringify(environment.font.family);
  stage.style.fontSize = `${environment.theme.fontSize}px`;
  stage.style.lineHeight = `${environment.theme.lineHeight}px`;
  stage.style.contain = "layout paint style";
  for (const [name, value] of Object.entries(environment.theme.cssVariables)) {
    stage.style.setProperty(name, value);
  }

  const host = ownerDocument.createElement("div");
  host.dataset.soeditorParityHost = options.kind;
  host.style.boxSizing = "border-box";
  host.style.width = "100%";
  host.style.height = "100%";
  host.style.overflow = "hidden";
  if (options.kind === "dom") {
    host.style.padding = `${environment.surface.padding}px`;
  }
  const reset = ownerDocument.createElement("style");
  reset.dataset.soeditorParityReset = "";
  reset.textContent = `
    [data-soeditor-parity-profile="${environment.profileId}"],
    [data-soeditor-parity-profile="${environment.profileId}"] * {
      box-sizing: border-box;
    }
    [data-soeditor-parity-profile="${environment.profileId}"][data-soeditor-parity-kind="dom"]
      [data-soeditor-parity-host="dom"] p {
      margin: 0;
      padding: 0;
      border: 0;
      color: inherit;
      font: inherit;
      line-height: inherit;
    }
  `;
  stage.append(reset, host);
  ownerDocument.body.append(stage);

  let disposed = false;
  return Object.freeze({
    kind: options.kind,
    stage,
    host,
    environment,
    screenshotOptions: environment.screenshot,
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      stage.remove();
      if (fontFace !== null) {
        ownerDocument.fonts.delete(fontFace);
      }
    },
  });
}

/**
 * Measure decoded, equal-size DOM and Canvas captures under the fixed fixture.
 *
 * Capture remains runner-owned (for example `vitest/browser` page.screenshot);
 * this pure helper owns alpha-composited weighted mass, binary geometry/shape,
 * color-aware neighborhood and exact-coordinate diagnostics. It intentionally
 * returns no global acceptance result: each Surface has its own correctness
 * gates, while caller-owned critical regions can use the explicit region
 * evaluator below this helper.
 */
export function measureCanvasSurfaceRasterDiagnosticsForTest(
  dom: CanvasParityPixelData,
  canvas: CanvasParityPixelData,
  environment: CanvasParityEnvironment = CANVAS_PARITY_ENVIRONMENT,
): CanvasSurfaceRasterDiagnostics {
  assertParityEnvironment(environment);
  assertPixelData(dom, "DOM");
  assertPixelData(canvas, "Canvas");
  if (dom.width !== canvas.width || dom.height !== canvas.height) {
    throw new Error("Canvas parity screenshot dimensions do not match");
  }
  const background = parseCanvasParityOpaqueHexBackgroundForTest(
    environment.theme.background,
  );
  const diagnostics = measureCanvasParityRegionRasterDiagnosticsForTest(
    dom,
    canvas,
    {
      region: Object.freeze({
        x: 0,
        y: 0,
        width: dom.width,
        height: dom.height,
      }),
      background,
      inkThreshold: environment.rasterDiagnostics.inkThreshold,
      neighborhoodRadius: environment.rasterDiagnostics.neighborhoodRadius,
      channelDelta: environment.rasterDiagnostics.channelDelta,
    },
  );
  const domInk = inkBounds(diagnostics.leftInk);
  const canvasInk = inkBounds(diagnostics.rightInk);
  let mismatchedPixels = 0;
  for (let offset = 0; offset < dom.data.length; offset += 4) {
    const domAlpha = dom.data[offset + 3]! / 255;
    const canvasAlpha = canvas.data[offset + 3]! / 255;
    const difference = Math.max(
      Math.abs(
        dom.data[offset]! * domAlpha +
          background.red * (1 - domAlpha) -
          (canvas.data[offset]! * canvasAlpha +
            background.red * (1 - canvasAlpha)),
      ),
      Math.abs(
        dom.data[offset + 1]! * domAlpha +
          background.green * (1 - domAlpha) -
          (canvas.data[offset + 1]! * canvasAlpha +
            background.green * (1 - canvasAlpha)),
      ),
      Math.abs(
        dom.data[offset + 2]! * domAlpha +
          background.blue * (1 - domAlpha) -
          (canvas.data[offset + 2]! * canvasAlpha +
            background.blue * (1 - canvasAlpha)),
      ),
    );
    if (difference > environment.rasterDiagnostics.channelDelta) {
      mismatchedPixels += 1;
    }
  }
  const mismatchedPixelRatio = roundToPrecision(
    mismatchedPixels / (dom.width * dom.height),
    8,
  );
  return Object.freeze({
    domInk,
    canvasInk,
    mismatchedPixelRatio,
    weightedInkMassDelta: diagnostics.inkCoverageDelta,
    binaryPixelCountDelta: diagnostics.binaryPixelCountDelta,
    weightedCentroidDelta: diagnostics.weightedCentroidDelta,
    weightedSpreadDelta: diagnostics.weightedSpreadDelta,
    inkPositionDelta: diagnostics.positionDelta,
    inkSizeDelta: diagnostics.sizeDelta,
    inkShapeMismatch: roundToPrecision(diagnostics.inkShapeMismatch, 8),
    exactActivePixelMismatch: roundToPrecision(
      diagnostics.exactActivePixelMismatch,
      8,
    ),
    neighborhoodActivePixelMismatch: roundToPrecision(
      diagnostics.neighborhoodActivePixelMismatch,
      8,
    ),
  });
}

/** Fail early when a browser run is not using the normative parity profile. */
export function assertCanvasParityBrowserEnvironmentForTest(
  ownerWindow: Window,
  environment: CanvasParityEnvironment = CANVAS_PARITY_ENVIRONMENT,
): void {
  assertParityEnvironment(environment);
  if (ownerWindow.devicePixelRatio !== environment.dpr) {
    throw new Error(
      `Canvas parity DPR mismatch: expected ${environment.dpr}, received ${ownerWindow.devicePixelRatio}`,
    );
  }
  if (
    ownerWindow.innerWidth !== environment.viewport.width ||
    ownerWindow.innerHeight !== environment.viewport.height
  ) {
    throw new Error(
      `Canvas parity viewport mismatch: expected ${environment.viewport.width}x${environment.viewport.height}, received ${ownerWindow.innerWidth}x${ownerWindow.innerHeight}`,
    );
  }
}

function compileParityTargetDisplayList(
  layout: DocumentLayout | FlowLayoutArtifact,
  environment: CanvasParityEnvironment,
): CanvasTargetDisplayList {
  assertParityEnvironment(environment);
  const { width, height } = environment.surface;
  const sourceRect = Object.freeze({
    x: 0,
    y: 0,
    width,
    height,
  }) satisfies LayoutRect;
  const targetClip = sourceRect;
  const paint = {
    layout,
    cssWidth: width,
    cssHeight: height,
    dpr: environment.dpr,
    zoom: environment.zoom,
    color: environment.theme.textColor,
    background: environment.theme.background,
    caret: null,
    selection: null,
    gridSelection: null,
    gridResizePreview: null,
    showCaret: false,
    sourceRect,
    targetClip,
  } as const;
  const backingWidth = Math.ceil(width * environment.dpr);
  const backingHeight = Math.ceil(height * environment.dpr);
  return compileCanvasTargetDisplayList({
    origin: {
      targetId: "parity-target",
      rasterId: "parity-raster",
      targetLocalRect: sourceRect,
      backingWidth,
      backingHeight,
    },
    targetBackground: compileCanvasTargetBackground({
      ...paint,
      pass: "background",
    }),
    placements: [
      {
        origin: {
          targetId: "parity-target",
          placementId: "parity-placement",
          fragmentId: "parity-fragment",
          flowId: "parity-flow",
        },
        background: compileCanvasPrimitiveDisplayList({
          ...paint,
          pass: "background",
        }),
        paragraph: compileParagraphRasterDisplayList({
          layout,
          dpr: environment.dpr,
          zoom: environment.zoom,
          sourceRect,
          targetClip,
        }),
        foreground: compileCanvasPrimitiveDisplayList({
          ...paint,
          pass: "foreground",
        }),
        overlay: compileCanvasPrimitiveDisplayList({
          ...paint,
          pass: "overlay",
        }),
      },
    ],
  });
}

interface StableSnapshotOptions {
  readonly precision: number;
  readonly identities: ReadonlyMap<string, string>;
}

function stableSnapshotValue(
  value: unknown,
  options: StableSnapshotOptions,
  propertyName?: string,
  memo = new WeakMap<object, CanvasParitySnapshotValue>(),
  active = new WeakSet<object>(),
): CanvasParitySnapshotValue {
  if (
    value === null ||
    typeof value === "boolean" ||
    typeof value === "string"
  ) {
    if (typeof value !== "string") {
      return value;
    }
    if (propertyName === "fingerprint") {
      return canonicalFingerprint(value, options);
    }
    return canonicalIdentity(value, propertyName, options.identities);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new RangeError("Canvas parity snapshots require finite numbers");
    }
    return roundToPrecision(value, options.precision);
  }
  if (typeof value === "undefined") {
    return null;
  }
  if (
    typeof value === "function" ||
    typeof value === "symbol" ||
    typeof value === "bigint"
  ) {
    throw new TypeError(
      `Canvas parity snapshots cannot serialize ${typeof value} values`,
    );
  }
  const prior = memo.get(value);
  if (prior !== undefined) {
    return prior;
  }
  if (active.has(value)) {
    throw new TypeError("Canvas parity snapshot input contains a cycle");
  }
  active.add(value);
  let result: CanvasParitySnapshotValue;
  if (Array.isArray(value)) {
    result = Object.freeze(
      value.map((entry) =>
        stableSnapshotValue(entry, options, propertyName, memo, active),
      ),
    );
  } else if (isReadonlyMap(value)) {
    const entries = [...value.entries()]
      .map(
        ([key, entry]) =>
          Object.freeze([
            stableSnapshotValue(key, options, "key", memo, active),
            stableSnapshotValue(entry, options, undefined, memo, active),
          ]) as readonly [CanvasParitySnapshotValue, CanvasParitySnapshotValue],
      )
      .sort(([left], [right]) =>
        JSON.stringify(left).localeCompare(JSON.stringify(right)),
      );
    result = Object.freeze({ entries: Object.freeze(entries) });
  } else if (isReadonlySet(value)) {
    const values = [...value]
      .map((entry) =>
        stableSnapshotValue(entry, options, propertyName, memo, active),
      )
      .sort((left, right) =>
        JSON.stringify(left).localeCompare(JSON.stringify(right)),
      );
    result = Object.freeze({ values: Object.freeze(values) });
  } else if (isParagraphArtifact(value)) {
    result = stableSnapshotValue(
      {
        kind: "paragraph-artifact",
        id: value.id,
        text: value.text,
        width: value.width,
        height: value.height,
        fontRevision: value.fontRevision,
        unresolvedCodepoints: value.unresolvedCodepoints,
        lines: value.lines,
        placeholders: value.placeholderRects(),
      },
      options,
      propertyName,
      memo,
      active,
    );
  } else if (isParagraphIntrinsicLayout(value)) {
    result = stableSnapshotValue(
      {
        kind: value.kind,
        lineMetricMode: value.lineMetricMode,
        id: value.id,
        sourceText: value.sourceText,
        paragraphText: value.paragraphText,
        inlineSize: value.inlineSize,
        width: value.width,
        height: value.height,
        paintBounds: value.paintBounds,
        fontRevision: value.fontRevision,
        unresolvedCodepoints: value.unresolvedCodepoints,
        lines: value.lines,
        flowHeight: value.flowHeight,
        flowLines: value.flowLines,
        nativeOriginY: value.nativeOriginY,
        textRuns: value.textRuns,
        placeholders: value.placeholders,
      },
      options,
      propertyName,
      memo,
      active,
    );
  } else if (propertyName === "command" && isLexicalCommand(value)) {
    result = "[LexicalCommand]";
  } else if (isPlainObject(value)) {
    const entries: Array<[string, CanvasParitySnapshotValue]> = [];
    for (const key of Object.keys(value).sort()) {
      const entry = value[key];
      if (
        entry === undefined ||
        typeof entry === "function" ||
        typeof entry === "symbol"
      ) {
        continue;
      }
      entries.push([
        key,
        stableSnapshotValue(entry, options, key, memo, active),
      ]);
    }
    result = Object.freeze(Object.fromEntries(entries));
  } else {
    throw new TypeError(
      `Canvas parity snapshot received unsupported ${value.constructor?.name ?? "object"}`,
    );
  }
  active.delete(value);
  memo.set(value, result);
  return result;
}

function collectParityIdentities(
  ...values: readonly unknown[]
): Map<string, string> {
  const identities = new Map<string, string>();
  const seen = new WeakSet<object>();
  const visit = (value: unknown): void => {
    if (value === null || typeof value !== "object" || seen.has(value)) {
      return;
    }
    seen.add(value);
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (isReadonlyMap(value)) {
      value.forEach((entry, key) => {
        visit(key);
        visit(entry);
      });
      return;
    }
    if (isReadonlySet(value)) {
      value.forEach(visit);
      return;
    }
    for (const [property, entry] of Object.entries(value)) {
      if (
        property === "key" &&
        typeof entry === "string" &&
        entry !== "root" &&
        !identities.has(entry)
      ) {
        identities.set(entry, `key-${identities.size + 1}`);
      }
      if (typeof entry !== "function") {
        visit(entry);
      }
    }
  };
  values.forEach(visit);
  return identities;
}

function canonicalIdentity(
  value: string,
  propertyName: string | undefined,
  identities: ReadonlyMap<string, string>,
): string {
  if (!isIdentityProperty(propertyName)) {
    return value;
  }
  const direct = identities.get(value);
  if (direct !== undefined) {
    return direct;
  }
  const source = [...identities.keys()]
    .filter((key) => value.startsWith(`${key}:`))
    .sort((left, right) => right.length - left.length)[0];
  if (source === undefined) {
    return value;
  }
  return `${identities.get(source)}${value.slice(source.length)}`;
}

function canonicalFingerprint(
  value: string,
  options: StableSnapshotOptions,
): string {
  try {
    return JSON.stringify(
      stableSnapshotValue(JSON.parse(value), options, undefined),
    );
  } catch {
    return value;
  }
}

function isIdentityProperty(propertyName: string | undefined): boolean {
  return (
    propertyName !== undefined &&
    (propertyName === "id" ||
      propertyName === "key" ||
      propertyName.endsWith("Id") ||
      propertyName.endsWith("Key") ||
      propertyName.endsWith("Keys"))
  );
}

function isParagraphArtifact(value: object): value is {
  readonly id: string;
  readonly text: string;
  readonly width: number;
  readonly height: number;
  readonly fontRevision: number;
  readonly unresolvedCodepoints: readonly number[];
  readonly lines: readonly unknown[];
  placeholderRects(): readonly unknown[];
  paint(...args: readonly unknown[]): void;
} {
  const candidate = value as {
    readonly id?: unknown;
    readonly text?: unknown;
    readonly lines?: unknown;
    readonly fontRevision?: unknown;
    readonly placeholderRects?: unknown;
    readonly paint?: unknown;
  };
  return (
    typeof candidate.id === "string" &&
    typeof candidate.text === "string" &&
    Array.isArray(candidate.lines) &&
    typeof candidate.fontRevision === "number" &&
    typeof candidate.placeholderRects === "function" &&
    typeof candidate.paint === "function"
  );
}

function isParagraphIntrinsicLayout(value: object): value is {
  readonly kind: "paragraph";
  readonly lineMetricMode: "stable-primary" | "natural";
  readonly id: string;
  readonly sourceText: string;
  readonly paragraphText: string;
  readonly inlineSize: number;
  readonly width: number;
  readonly height: number;
  readonly paintBounds: unknown;
  readonly fontRevision: number;
  readonly unresolvedCodepoints: readonly number[];
  readonly lines: readonly unknown[];
  readonly flowHeight: number;
  readonly flowLines: readonly unknown[];
  readonly nativeOriginY: number;
  readonly textRuns: readonly unknown[];
  readonly placeholders: readonly unknown[];
  caretRect(...args: readonly unknown[]): unknown;
  selectionRects(...args: readonly unknown[]): unknown;
} {
  const candidate = value as {
    readonly kind?: unknown;
    readonly lineMetricMode?: unknown;
    readonly sourceText?: unknown;
    readonly paragraphText?: unknown;
    readonly caretRect?: unknown;
    readonly selectionRects?: unknown;
  };
  return (
    candidate.kind === "paragraph" &&
    (candidate.lineMetricMode === "stable-primary" ||
      candidate.lineMetricMode === "natural") &&
    typeof candidate.sourceText === "string" &&
    typeof candidate.paragraphText === "string" &&
    typeof candidate.caretRect === "function" &&
    typeof candidate.selectionRects === "function"
  );
}

function isLexicalCommand(value: object): boolean {
  const candidate = value as { readonly type?: unknown };
  return (
    Object.hasOwn(value, "type") &&
    Object.keys(value).length === 1 &&
    (candidate.type === undefined || typeof candidate.type === "string")
  );
}

function isReadonlyMap(value: object): value is ReadonlyMap<unknown, unknown> {
  const candidate = value as Partial<ReadonlyMap<unknown, unknown>>;
  return (
    (value instanceof Map ||
      Object.prototype.toString.call(value) === "[object ReadonlyMap]") &&
    typeof candidate.entries === "function" &&
    typeof candidate.get === "function" &&
    typeof candidate.has === "function"
  );
}

function isReadonlySet(value: object): value is ReadonlySet<unknown> {
  const candidate = value as Partial<ReadonlySet<unknown>>;
  return (
    (value instanceof Set ||
      Object.prototype.toString.call(value) === "[object ReadonlySet]") &&
    typeof candidate.values === "function" &&
    typeof candidate.has === "function"
  );
}

function isPlainObject(
  value: object,
): value is Readonly<Record<string, unknown>> {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function roundToPrecision(value: number, precision: number): number {
  const scale = 10 ** precision;
  const rounded = Math.round(value * scale) / scale;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle === undefined) {
    throw new Error("Canvas parity font verification requires Web Crypto");
  }
  const digest = await subtle.digest("SHA-256", bytes.slice().buffer);
  return [...new Uint8Array(digest)]
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
}

function assertParityEnvironment(environment: CanvasParityEnvironment): void {
  if (environment.profileId !== CANVAS_PARITY_PROFILE_ID) {
    throw new Error("Canvas parity environment profile is not supported");
  }
  if (environment.canvasKitVersion !== CANVAS_PARITY_CANVASKIT_VERSION) {
    throw new Error("Canvas parity CanvasKit version does not match Core");
  }
  if (
    environment.font.id !== CANVAS_PARITY_FONT_ID ||
    environment.font.family !== CANVAS_PARITY_FONT_FAMILY ||
    environment.font.sha256 !== CANVAS_PARITY_FONT_SHA256
  ) {
    throw new Error("Canvas parity fixed font domain does not match Core");
  }
  if (environment.dpr !== 1 || environment.zoom !== 1) {
    throw new Error("Canvas parity DPR and zoom must both equal 1");
  }
  if (
    environment.viewport.width !== 800 ||
    environment.viewport.height !== 600 ||
    environment.surface.width !== 640 ||
    environment.surface.height !== 360 ||
    environment.surface.padding !== 16
  ) {
    throw new Error("Canvas parity viewport geometry does not match Core");
  }
  if (
    environment.geometryPrecision !== 4 ||
    environment.theme.colorScheme !== "light" ||
    environment.theme.background !== "#ffffff" ||
    environment.theme.textColor !== "#111827" ||
    environment.theme.selectionColor !== "rgba(37, 99, 235, 0.24)" ||
    environment.theme.fontSize !== 16 ||
    environment.theme.lineHeight !== 24
  ) {
    throw new Error(
      "Canvas parity theme or geometry policy does not match Core",
    );
  }
  if (
    environment.screenshot.comparatorName !== "pixelmatch" ||
    environment.screenshot.comparatorOptions.allowedMismatchedPixelRatio !==
      0.005 ||
    environment.screenshot.comparatorOptions.threshold !== 0.1 ||
    environment.screenshot.comparatorOptions.includeAA !== false ||
    environment.rasterDiagnostics.channelDelta !== 25 ||
    environment.rasterDiagnostics.inkThreshold !== 8 ||
    environment.rasterDiagnostics.neighborhoodRadius !== 2
  ) {
    throw new Error("Canvas parity comparison policy does not match Core");
  }
}

function assertPixelData(
  value: CanvasParityPixelData,
  surface: "DOM" | "Canvas",
): void {
  if (
    !Number.isSafeInteger(value.width) ||
    value.width <= 0 ||
    !Number.isSafeInteger(value.height) ||
    value.height <= 0 ||
    !(value.data instanceof Uint8ClampedArray) ||
    value.data.length !== value.width * value.height * 4
  ) {
    throw new TypeError(`${surface} parity pixels are invalid`);
  }
}

function inkBounds(
  ink: CanvasParityInkSummary | null,
): CanvasParityInkBounds | null {
  return ink === null
    ? null
    : Object.freeze({
        x: ink.x,
        y: ink.y,
        width: ink.width,
        height: ink.height,
      });
}
