export interface CanvasParityMetricPixelData {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

export interface CanvasParityPixelRegion {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface CanvasParityRgbBackground {
  readonly red: number;
  readonly green: number;
  readonly blue: number;
}

export interface CanvasParityWeightedPoint {
  readonly x: number;
  readonly y: number;
}

export interface CanvasParityInkSummary {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** Thresholded binary-mask area, retained as a diagnostic. */
  readonly pixelCount: number;
  /** Background-composited, square-root-compressed sRGB contrast mass. */
  readonly inkMass: number;
  readonly weightedCentroid: CanvasParityWeightedPoint | null;
  readonly weightedSpread: CanvasParityWeightedPoint | null;
}

export interface CanvasParityNeighborhoodActiveComparison {
  readonly mismatch: number;
  readonly leftUnmatchedPixels: number;
  readonly rightUnmatchedPixels: number;
  readonly totalInkPixels: number;
}

export interface CanvasParityNeighborhoodActiveOptions {
  /** Inclusive Chebyshev search radius in screenshot pixels. */
  readonly radius: number;
  /** Maximum background-composited RGB delta accepted as the same color. */
  readonly channelTolerance: number;
}

export interface CanvasParityRegionThresholds {
  readonly position: number;
  readonly size: number;
  readonly inkCoverage: number;
  readonly inkShape: number;
  readonly activePixels: number;
  readonly channelDelta: number;
}

export interface CanvasParityRegionRasterDiagnostics {
  readonly leftInk: CanvasParityInkSummary | null;
  readonly rightInk: CanvasParityInkSummary | null;
  readonly positionDelta: number | null;
  readonly sizeDelta: number | null;
  readonly inkCoverageDelta: number | null;
  readonly binaryPixelCountDelta: number | null;
  readonly weightedCentroidDelta: number | null;
  readonly weightedSpreadDelta: number | null;
  readonly inkShapeMismatch: number;
  /** Exact-coordinate color mismatch is diagnostic, not an acceptance gate. */
  readonly exactActivePixelMismatch: number;
  /** Symmetric color-aware neighborhood mismatch used by the active gate. */
  readonly neighborhoodActivePixelMismatch: number;
}

export interface CanvasParityRegionComparison extends CanvasParityRegionRasterDiagnostics {
  readonly comparable: boolean;
}

export interface MeasureCanvasParityRegionRasterDiagnosticsOptions {
  readonly region: CanvasParityPixelRegion;
  readonly background: CanvasParityRgbBackground;
  readonly inkThreshold: number;
  /** Radius used only to measure color-aware neighborhood correspondence. */
  readonly neighborhoodRadius: number;
  /** Color delta used only to measure active-pixel correspondence. */
  readonly channelDelta: number;
}

export interface CompareCanvasParityRegionPixelsOptions {
  readonly region: CanvasParityPixelRegion;
  readonly background: CanvasParityRgbBackground;
  readonly inkThreshold: number;
  readonly thresholds: CanvasParityRegionThresholds;
}

export function parseCanvasParityOpaqueHexBackgroundForTest(
  value: string,
): CanvasParityRgbBackground {
  const match = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(value);
  if (match === null) {
    throw new Error(`Parity stage background must be opaque #rrggbb: ${value}`);
  }
  return Object.freeze({
    red: Number.parseInt(match[1]!, 16),
    green: Number.parseInt(match[2]!, 16),
    blue: Number.parseInt(match[3]!, 16),
  });
}

/** Build threshold ink relative to the declared opaque stage background. */
export function createCanvasParityInkMaskForTest(
  pixels: CanvasParityMetricPixelData,
  region: CanvasParityPixelRegion,
  background: CanvasParityRgbBackground,
  threshold: number,
): Uint8Array {
  assertPixelRegion(pixels, region);
  assertBackground(background);
  assertByteRange(threshold, "Canvas parity ink threshold");
  const mask = new Uint8Array(region.width * region.height);
  for (let y = 0; y < region.height; y += 1) {
    for (let x = 0; x < region.width; x += 1) {
      const color = compositedRgbAt(
        pixels,
        region.x + x,
        region.y + y,
        background,
      );
      if (
        Math.max(
          Math.abs(background.red - color[0]),
          Math.abs(background.green - color[1]),
          Math.abs(background.blue - color[2]),
        ) > threshold
      ) {
        mask[y * region.width + x] = 1;
      }
    }
  }
  return mask;
}

export function summarizeCanvasParityInkForTest(
  pixels: CanvasParityMetricPixelData,
  mask: Uint8Array,
  region: CanvasParityPixelRegion,
  background: CanvasParityRgbBackground,
): CanvasParityInkSummary | null {
  assertRegionInput(pixels, mask, region);
  assertBackground(background);
  let left = region.width;
  let top = region.height;
  let right = -1;
  let bottom = -1;
  let pixelCount = 0;
  let inkMass = 0;
  let weightedX = 0;
  let weightedY = 0;
  for (let y = 0; y < region.height; y += 1) {
    for (let x = 0; x < region.width; x += 1) {
      if (mask[y * region.width + x] === 1) {
        pixelCount += 1;
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
      }
      const offset = ((region.y + y) * pixels.width + region.x + x) * 4;
      const weight = compositedInkWeight(
        pixels.data[offset]!,
        pixels.data[offset + 1]!,
        pixels.data[offset + 2]!,
        pixels.data[offset + 3]!,
        background,
      );
      if (weight === 0) {
        continue;
      }
      const absoluteX = region.x + x + 0.5;
      const absoluteY = region.y + y + 0.5;
      inkMass += weight;
      weightedX += absoluteX * weight;
      weightedY += absoluteY * weight;
    }
  }
  if (pixelCount === 0) {
    return null;
  }
  const bounds = {
    x: region.x + left,
    y: region.y + top,
    width: right - left + 1,
    height: bottom - top + 1,
    pixelCount,
    inkMass,
  } as const;
  if (inkMass === 0) {
    return Object.freeze({
      ...bounds,
      weightedCentroid: null,
      weightedSpread: null,
    });
  }
  const centroidX = weightedX / inkMass;
  const centroidY = weightedY / inkMass;
  let weightedVarianceX = 0;
  let weightedVarianceY = 0;
  for (let y = 0; y < region.height; y += 1) {
    for (let x = 0; x < region.width; x += 1) {
      const offset = ((region.y + y) * pixels.width + region.x + x) * 4;
      const weight = compositedInkWeight(
        pixels.data[offset]!,
        pixels.data[offset + 1]!,
        pixels.data[offset + 2]!,
        pixels.data[offset + 3]!,
        background,
      );
      const deltaX = region.x + x + 0.5 - centroidX;
      const deltaY = region.y + y + 0.5 - centroidY;
      weightedVarianceX += deltaX * deltaX * weight;
      weightedVarianceY += deltaY * deltaY * weight;
    }
  }
  return Object.freeze({
    ...bounds,
    weightedCentroid: Object.freeze({ x: centroidX, y: centroidY }),
    weightedSpread: Object.freeze({
      x: Math.sqrt(weightedVarianceX / inkMass),
      y: Math.sqrt(weightedVarianceY / inkMass),
    }),
  });
}

export function relativeCanvasParityMetricDeltaForTest(
  left: number,
  right: number,
): number {
  const maximum = Math.max(Math.abs(left), Math.abs(right));
  return maximum === 0 ? 0 : Math.abs(left - right) / maximum;
}

export function canvasParityPointAxisDeltaForTest(
  left: CanvasParityWeightedPoint,
  right: CanvasParityWeightedPoint,
): number {
  return Math.max(Math.abs(left.x - right.x), Math.abs(left.y - right.y));
}

/** Symmetric binary-mask mismatch with a one-pixel neighborhood. */
export function compareCanvasParityInkShapeForTest(
  left: Uint8Array,
  right: Uint8Array,
  width: number,
  height: number,
): number {
  assertMasks(left, right, width, height);
  let inkPixels = 0;
  let unmatchedPixels = 0;
  const countUnmatched = (source: Uint8Array, target: Uint8Array): void => {
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (source[y * width + x] !== 1) {
          continue;
        }
        inkPixels += 1;
        if (!hasNeighboringInk(target, width, height, x, y)) {
          unmatchedPixels += 1;
        }
      }
    }
  };
  countUnmatched(left, right);
  countUnmatched(right, left);
  return inkPixels === 0 ? 1 : unmatchedPixels / inkPixels;
}

export function compareCanvasParityColorAwareNeighborhoodActiveForTest(
  leftPixels: CanvasParityMetricPixelData,
  rightPixels: CanvasParityMetricPixelData,
  leftMask: Uint8Array,
  rightMask: Uint8Array,
  region: CanvasParityPixelRegion,
  background: CanvasParityRgbBackground,
  options: CanvasParityNeighborhoodActiveOptions,
): CanvasParityNeighborhoodActiveComparison {
  assertComparableScreenshots(leftPixels, rightPixels);
  assertRegionInput(leftPixels, leftMask, region);
  assertRegionInput(rightPixels, rightMask, region);
  assertBackground(background);
  if (!Number.isSafeInteger(options.radius) || options.radius < 0) {
    throw new RangeError(
      "Neighborhood active radius must be a non-negative safe integer",
    );
  }
  assertByteRange(
    options.channelTolerance,
    "Neighborhood active channel tolerance",
  );
  const leftInkPixels = countMaskInk(leftMask);
  const rightInkPixels = countMaskInk(rightMask);
  const totalInkPixels = leftInkPixels + rightInkPixels;
  const leftUnmatchedPixels = countColorUnmatchedInk(
    leftPixels,
    rightPixels,
    leftMask,
    rightMask,
    region,
    background,
    options,
  );
  const rightUnmatchedPixels = countColorUnmatchedInk(
    rightPixels,
    leftPixels,
    rightMask,
    leftMask,
    region,
    background,
    options,
  );
  return Object.freeze({
    mismatch:
      totalInkPixels === 0
        ? 1
        : (leftUnmatchedPixels + rightUnmatchedPixels) / totalInkPixels,
    leftUnmatchedPixels,
    rightUnmatchedPixels,
    totalInkPixels,
  });
}

/** Measure one raster region without deciding whether two Surfaces are equal. */
export function measureCanvasParityRegionRasterDiagnosticsForTest(
  left: CanvasParityMetricPixelData,
  right: CanvasParityMetricPixelData,
  options: MeasureCanvasParityRegionRasterDiagnosticsOptions,
): CanvasParityRegionRasterDiagnostics {
  assertComparableScreenshots(left, right);
  assertNonNegativeInteger(
    options.neighborhoodRadius,
    "Canvas parity neighborhood radius",
  );
  assertByteRange(options.channelDelta, "Canvas parity channel delta");
  const leftMask = createCanvasParityInkMaskForTest(
    left,
    options.region,
    options.background,
    options.inkThreshold,
  );
  const rightMask = createCanvasParityInkMaskForTest(
    right,
    options.region,
    options.background,
    options.inkThreshold,
  );
  const leftInk = summarizeCanvasParityInkForTest(
    left,
    leftMask,
    options.region,
    options.background,
  );
  const rightInk = summarizeCanvasParityInkForTest(
    right,
    rightMask,
    options.region,
    options.background,
  );
  const positionDelta =
    leftInk === null || rightInk === null
      ? null
      : Math.max(
          Math.abs(leftInk.x - rightInk.x),
          Math.abs(leftInk.y - rightInk.y),
        );
  const sizeDelta =
    leftInk === null || rightInk === null
      ? null
      : Math.max(
          Math.abs(leftInk.width - rightInk.width),
          Math.abs(leftInk.height - rightInk.height),
        );
  const inkCoverageDelta =
    leftInk === null || rightInk === null
      ? null
      : relativeCanvasParityMetricDeltaForTest(
          leftInk.inkMass,
          rightInk.inkMass,
        );
  const binaryPixelCountDelta =
    leftInk === null || rightInk === null
      ? null
      : relativeCanvasParityMetricDeltaForTest(
          leftInk.pixelCount,
          rightInk.pixelCount,
        );
  const weightedCentroidDelta =
    leftInk?.weightedCentroid == null || rightInk?.weightedCentroid == null
      ? null
      : canvasParityPointAxisDeltaForTest(
          leftInk.weightedCentroid,
          rightInk.weightedCentroid,
        );
  const weightedSpreadDelta =
    leftInk?.weightedSpread == null || rightInk?.weightedSpread == null
      ? null
      : canvasParityPointAxisDeltaForTest(
          leftInk.weightedSpread,
          rightInk.weightedSpread,
        );
  const inkShapeMismatch = compareCanvasParityInkShapeForTest(
    leftMask,
    rightMask,
    options.region.width,
    options.region.height,
  );
  const exactActivePixelMismatch = compareExactActivePixels(
    left,
    right,
    options.region,
    dilateMask(
      unionMask(leftMask, rightMask),
      options.region.width,
      options.region.height,
    ),
    options.background,
    options.channelDelta,
  );
  const neighborhoodActivePixelMismatch =
    compareCanvasParityColorAwareNeighborhoodActiveForTest(
      left,
      right,
      leftMask,
      rightMask,
      options.region,
      options.background,
      {
        radius: options.neighborhoodRadius,
        channelTolerance: options.channelDelta,
      },
    ).mismatch;
  return Object.freeze({
    leftInk,
    rightInk,
    positionDelta,
    sizeDelta,
    inkCoverageDelta,
    binaryPixelCountDelta,
    weightedCentroidDelta,
    weightedSpreadDelta,
    inkShapeMismatch,
    exactActivePixelMismatch,
    neighborhoodActivePixelMismatch,
  });
}

/** Evaluate one caller-owned critical region against explicit thresholds. */
export function compareCanvasParityRegionPixelsForTest(
  left: CanvasParityMetricPixelData,
  right: CanvasParityMetricPixelData,
  options: CompareCanvasParityRegionPixelsOptions,
): CanvasParityRegionComparison {
  assertRegionThresholds(options.thresholds);
  const diagnostics = measureCanvasParityRegionRasterDiagnosticsForTest(
    left,
    right,
    {
      region: options.region,
      background: options.background,
      inkThreshold: options.inkThreshold,
      neighborhoodRadius: options.thresholds.position,
      channelDelta: options.thresholds.channelDelta,
    },
  );
  return Object.freeze({
    ...diagnostics,
    comparable:
      diagnostics.positionDelta !== null &&
      diagnostics.sizeDelta !== null &&
      diagnostics.inkCoverageDelta !== null &&
      diagnostics.positionDelta <= options.thresholds.position &&
      diagnostics.sizeDelta <= options.thresholds.size &&
      diagnostics.inkCoverageDelta <= options.thresholds.inkCoverage &&
      diagnostics.inkShapeMismatch <= options.thresholds.inkShape &&
      diagnostics.neighborhoodActivePixelMismatch <=
        options.thresholds.activePixels,
  });
}

function compareExactActivePixels(
  left: CanvasParityMetricPixelData,
  right: CanvasParityMetricPixelData,
  region: CanvasParityPixelRegion,
  activeMask: Uint8Array,
  background: CanvasParityRgbBackground,
  channelTolerance: number,
): number {
  let activePixels = 0;
  let mismatchedPixels = 0;
  for (let y = 0; y < region.height; y += 1) {
    for (let x = 0; x < region.width; x += 1) {
      if (activeMask[y * region.width + x] !== 1) {
        continue;
      }
      activePixels += 1;
      if (
        maximumChannelDelta(
          compositedRgbAt(left, region.x + x, region.y + y, background),
          compositedRgbAt(right, region.x + x, region.y + y, background),
        ) > channelTolerance
      ) {
        mismatchedPixels += 1;
      }
    }
  }
  return activePixels === 0 ? 1 : mismatchedPixels / activePixels;
}

function countColorUnmatchedInk(
  sourcePixels: CanvasParityMetricPixelData,
  targetPixels: CanvasParityMetricPixelData,
  sourceMask: Uint8Array,
  targetMask: Uint8Array,
  region: CanvasParityPixelRegion,
  background: CanvasParityRgbBackground,
  options: CanvasParityNeighborhoodActiveOptions,
): number {
  let unmatchedPixels = 0;
  for (let y = 0; y < region.height; y += 1) {
    for (let x = 0; x < region.width; x += 1) {
      if (sourceMask[y * region.width + x] !== 1) {
        continue;
      }
      const sourceColor = compositedRgbAt(
        sourcePixels,
        region.x + x,
        region.y + y,
        background,
      );
      let matched = false;
      for (
        let offsetY = -options.radius;
        offsetY <= options.radius && !matched;
        offsetY += 1
      ) {
        const targetY = y + offsetY;
        if (targetY < 0 || targetY >= region.height) {
          continue;
        }
        for (
          let offsetX = -options.radius;
          offsetX <= options.radius;
          offsetX += 1
        ) {
          const targetX = x + offsetX;
          if (
            targetX < 0 ||
            targetX >= region.width ||
            targetMask[targetY * region.width + targetX] !== 1
          ) {
            continue;
          }
          if (
            maximumChannelDelta(
              sourceColor,
              compositedRgbAt(
                targetPixels,
                region.x + targetX,
                region.y + targetY,
                background,
              ),
            ) <= options.channelTolerance
          ) {
            matched = true;
            break;
          }
        }
      }
      if (!matched) {
        unmatchedPixels += 1;
      }
    }
  }
  return unmatchedPixels;
}

type CompositedRgb = readonly [red: number, green: number, blue: number];

function compositedRgbAt(
  pixels: CanvasParityMetricPixelData,
  x: number,
  y: number,
  background: CanvasParityRgbBackground,
): CompositedRgb {
  const offset = (y * pixels.width + x) * 4;
  const alpha = pixels.data[offset + 3]! / 255;
  return [
    pixels.data[offset]! * alpha + background.red * (1 - alpha),
    pixels.data[offset + 1]! * alpha + background.green * (1 - alpha),
    pixels.data[offset + 2]! * alpha + background.blue * (1 - alpha),
  ];
}

function compositedInkWeight(
  red: number,
  green: number,
  blue: number,
  alphaByte: number,
  background: CanvasParityRgbBackground,
): number {
  const alpha = alphaByte / 255;
  const compositedRed = red * alpha + background.red * (1 - alpha);
  const compositedGreen = green * alpha + background.green * (1 - alpha);
  const compositedBlue = blue * alpha + background.blue * (1 - alpha);
  const normalizedContrast =
    (0.2126 * Math.abs(background.red - compositedRed) +
      0.7152 * Math.abs(background.green - compositedGreen) +
      0.0722 * Math.abs(background.blue - compositedBlue)) /
    255;
  return Math.sqrt(normalizedContrast);
}

function maximumChannelDelta(
  left: CompositedRgb,
  right: CompositedRgb,
): number {
  return Math.max(
    Math.abs(left[0] - right[0]),
    Math.abs(left[1] - right[1]),
    Math.abs(left[2] - right[2]),
  );
}

function hasNeighboringInk(
  mask: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
): boolean {
  for (let offsetY = -1; offsetY <= 1; offsetY += 1) {
    for (let offsetX = -1; offsetX <= 1; offsetX += 1) {
      const nextX = x + offsetX;
      const nextY = y + offsetY;
      if (
        nextX >= 0 &&
        nextX < width &&
        nextY >= 0 &&
        nextY < height &&
        mask[nextY * width + nextX] === 1
      ) {
        return true;
      }
    }
  }
  return false;
}

function unionMask(left: Uint8Array, right: Uint8Array): Uint8Array {
  const union = new Uint8Array(left.length);
  for (let index = 0; index < union.length; index += 1) {
    union[index] = left[index] === 1 || right[index] === 1 ? 1 : 0;
  }
  return union;
}

function dilateMask(
  mask: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const dilated = new Uint8Array(mask.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (mask[y * width + x] !== 1) {
        continue;
      }
      for (let offsetY = -1; offsetY <= 1; offsetY += 1) {
        for (let offsetX = -1; offsetX <= 1; offsetX += 1) {
          const nextX = x + offsetX;
          const nextY = y + offsetY;
          if (nextX >= 0 && nextX < width && nextY >= 0 && nextY < height) {
            dilated[nextY * width + nextX] = 1;
          }
        }
      }
    }
  }
  return dilated;
}

function countMaskInk(mask: Uint8Array): number {
  let count = 0;
  for (const value of mask) {
    if (value === 1) {
      count += 1;
    }
  }
  return count;
}

function assertMasks(
  left: Uint8Array,
  right: Uint8Array,
  width: number,
  height: number,
): void {
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    left.length !== width * height ||
    right.length !== width * height
  ) {
    throw new Error("Ink shape masks do not match their dimensions");
  }
  assertBinaryMask(left);
  assertBinaryMask(right);
}

function assertRegionInput(
  pixels: CanvasParityMetricPixelData,
  mask: Uint8Array,
  region: CanvasParityPixelRegion,
): void {
  assertPixelRegion(pixels, region);
  if (mask.length !== region.width * region.height) {
    throw new Error("Ink mask dimensions do not match its region");
  }
  assertBinaryMask(mask);
}

function assertPixelRegion(
  pixels: CanvasParityMetricPixelData,
  region: CanvasParityPixelRegion,
): void {
  if (
    !Number.isSafeInteger(pixels.width) ||
    !Number.isSafeInteger(pixels.height) ||
    pixels.width <= 0 ||
    pixels.height <= 0 ||
    !(pixels.data instanceof Uint8ClampedArray) ||
    pixels.data.length !== pixels.width * pixels.height * 4 ||
    !Number.isSafeInteger(region.x) ||
    !Number.isSafeInteger(region.y) ||
    !Number.isSafeInteger(region.width) ||
    !Number.isSafeInteger(region.height) ||
    region.width <= 0 ||
    region.height <= 0 ||
    region.x < 0 ||
    region.y < 0 ||
    region.x + region.width > pixels.width ||
    region.y + region.height > pixels.height
  ) {
    throw new Error("Ink region is outside its screenshot pixels");
  }
}

function assertComparableScreenshots(
  left: CanvasParityMetricPixelData,
  right: CanvasParityMetricPixelData,
): void {
  if (left.width !== right.width || left.height !== right.height) {
    throw new Error("Parity screenshot dimensions differ");
  }
}

function assertRegionThresholds(
  thresholds: CanvasParityRegionThresholds,
): void {
  for (const [name, value] of Object.entries(thresholds)) {
    if (!Number.isFinite(value) || value < 0) {
      throw new RangeError(
        `Canvas parity ${name} threshold must be non-negative`,
      );
    }
  }
  if (!Number.isSafeInteger(thresholds.position)) {
    throw new RangeError(
      "Canvas parity position threshold must be a safe integer",
    );
  }
  for (const [name, value] of [
    ["inkCoverage", thresholds.inkCoverage],
    ["inkShape", thresholds.inkShape],
    ["activePixels", thresholds.activePixels],
  ] as const) {
    if (value > 1) {
      throw new RangeError(`Canvas parity ${name} threshold must be in [0, 1]`);
    }
  }
  assertByteRange(thresholds.channelDelta, "Canvas parity channel delta");
}

function assertBackground(background: CanvasParityRgbBackground): void {
  assertByteRange(background.red, "Canvas parity background red");
  assertByteRange(background.green, "Canvas parity background green");
  assertByteRange(background.blue, "Canvas parity background blue");
}

function assertBinaryMask(mask: Uint8Array): void {
  if (mask.some((value) => value !== 0 && value !== 1)) {
    throw new TypeError("Canvas parity ink masks must contain only 0 or 1");
  }
}

function assertByteRange(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0 || value > 255) {
    throw new RangeError(`${label} must be in [0, 255]`);
  }
}

function assertNonNegativeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative safe integer`);
  }
}
