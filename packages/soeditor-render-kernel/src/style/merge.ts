import type { CanvasChromeStyle, CanvasTextStyle } from "./types.js";

export function mergeCanvasTextStyleLayers(
  ...layers: readonly (CanvasTextStyle | undefined)[]
): CanvasTextStyle | undefined {
  return mergeStyleLayers(layers);
}

export function mergeCanvasChromeStyleLayers(
  ...layers: readonly (CanvasChromeStyle | undefined)[]
): CanvasChromeStyle | undefined {
  let merged: CanvasChromeStyle | undefined;
  let marks:
    NonNullable<CanvasChromeStyle["textLineMarks"]>[number][] | undefined;
  for (const layer of layers) {
    if (layer === undefined) continue;
    merged = { ...merged, ...layer };
    if (layer.textLineMarks !== undefined && layer.textLineMarks.length > 0) {
      marks =
        marks === undefined
          ? [...layer.textLineMarks]
          : [...marks, ...layer.textLineMarks];
    }
  }
  if (merged === undefined) return undefined;
  if (marks !== undefined) {
    return Object.freeze({ ...merged, textLineMarks: Object.freeze(marks) });
  }
  return Object.freeze(merged);
}

function mergeStyleLayers<TStyle extends object>(
  layers: readonly (TStyle | undefined)[],
): TStyle | undefined {
  let merged: TStyle | undefined;
  for (const layer of layers) {
    if (layer !== undefined) {
      merged = { ...merged, ...layer };
    }
  }
  return merged === undefined ? undefined : Object.freeze(merged);
}
