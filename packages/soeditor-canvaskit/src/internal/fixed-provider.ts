import type { CanvasKit } from "canvaskit-wasm";

import { GraphicsDisposedError } from "@soeditor/render-kernel";
import type {
  CanvasGraphicsProvider,
  FontAssetInput,
  ParagraphArtifact,
  ParagraphInput,
  RasterCanvas,
  RasterSurface,
} from "@soeditor/render-kernel";
import {
  createFontRegistry,
  type CanvasKitFontRegistry,
} from "./font-registry.js";
import { CanvasKitRasterSurface } from "./raster-surface.js";

// Kept apart from provider.ts so the public declaration graph never imports
// canvaskit-wasm types.
/** @internal Builds a provider on an already loaded (or fake) CanvasKit. */
export function createCanvasKitGraphicsProviderFromModule(
  canvasKit: CanvasKit,
  fonts: readonly FontAssetInput[],
): CanvasGraphicsProvider {
  return new FixedCanvasKitGraphicsProvider(
    canvasKit,
    createFontRegistry(canvasKit, fonts),
  );
}

class FixedCanvasKitGraphicsProvider implements CanvasGraphicsProvider {
  readonly #canvasKit: CanvasKit;
  readonly #registry: CanvasKitFontRegistry;

  constructor(canvasKit: CanvasKit, registry: CanvasKitFontRegistry) {
    this.#canvasKit = canvasKit;
    this.#registry = registry;
  }

  get fontRevision(): number {
    return this.#registry.revision;
  }

  get disposed(): boolean {
    return this.#registry.disposed;
  }

  appendFonts(fonts: readonly FontAssetInput[]): number {
    this.#assertActive();
    return this.#registry.appendFonts(fonts);
  }

  createParagraph(input: ParagraphInput): ParagraphArtifact {
    this.#assertActive();
    return this.#registry.createParagraph(input);
  }

  createRasterSurface(
    canvas: RasterCanvas,
    width: number,
    height: number,
  ): RasterSurface {
    this.#assertActive();
    return new CanvasKitRasterSurface(this.#canvasKit, canvas, width, height);
  }

  dispose(): void {
    this.#registry.dispose();
  }

  [Symbol.dispose](): void {
    this.dispose();
  }

  #assertActive(): void {
    if (this.#registry.disposed) {
      throw new GraphicsDisposedError("CanvasGraphicsProvider");
    }
  }
}
