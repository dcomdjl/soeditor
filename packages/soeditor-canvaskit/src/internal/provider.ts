import { FontRegistryError } from "@soeditor/render-kernel";
import type {
  CanvasGraphicsProvider,
  FontAssetInput,
} from "@soeditor/render-kernel";
import { createCanvasKitGraphicsProviderFromModule } from "./fixed-provider.js";
import { loadCanvasKit } from "./runtime.js";

export interface CanvasKitGraphicsProviderOptions {
  /** Resolves CanvasKit's `canvaskit.wasm`; the first load in a realm wins. */
  readonly locateFile?: (file: string) => string;
  /**
   * Initial assets of the provider's append-only font domain.
   *
   * Register each family before using it in ParagraphInput.
   * CanvasKit dynamic/system fallback remains disabled.
   */
  readonly fonts: readonly FontAssetInput[];
}

/**
 * Initializes the pinned CanvasKit backend and registers its initial font
 * domain.
 *
 * The CanvasKit module is shared per realm and intentionally remains loaded
 * when this provider is disposed. The provider owns only its font registry.
 */
export async function createCanvasKitGraphicsProvider(
  options: CanvasKitGraphicsProviderOptions,
): Promise<CanvasGraphicsProvider> {
  if (options.fonts.length === 0) {
    throw new FontRegistryError(
      "CanvasKit graphics provider requires at least one fixed font asset",
    );
  }
  const canvasKit = await loadCanvasKit(options.locateFile);
  return createCanvasKitGraphicsProviderFromModule(canvasKit, options.fonts);
}
