export type RulerSurfaceMode = "dom" | "canvas";

export interface RulerSurfaceCapabilities {
  readonly pageMargins: true;
  readonly headerFooterDistances: true;
  readonly paragraphStartEndIndent: true;
  readonly paragraphFirstLineIndent: boolean;
  readonly paragraphHangingIndent: boolean;
  readonly paragraphTabStops: false;
}

const DOM_CAPABILITIES: RulerSurfaceCapabilities = Object.freeze({
  pageMargins: true,
  headerFooterDistances: true,
  paragraphStartEndIndent: true,
  paragraphFirstLineIndent: true,
  paragraphHangingIndent: true,
  paragraphTabStops: false,
});

const CANVAS_CAPABILITIES: RulerSurfaceCapabilities = Object.freeze({
  pageMargins: true,
  headerFooterDistances: true,
  paragraphStartEndIndent: true,
  paragraphFirstLineIndent: false,
  paragraphHangingIndent: false,
  paragraphTabStops: false,
});

export function getRulerSurfaceCapabilities(
  surfaceMode: RulerSurfaceMode,
): RulerSurfaceCapabilities {
  return surfaceMode === "dom" ? DOM_CAPABILITIES : CANVAS_CAPABILITIES;
}
