/** CanvasKit/SkParagraph backend. */
export { CanvasKitInitializationError } from "./errors.js";
export {
  createCanvasKitGraphicsProvider,
  type CanvasKitGraphicsProviderOptions,
} from "./internal/provider.js";
export {
  createOnDemandFontLoader,
  type OnDemandFontChunkDescriptor,
  type OnDemandFontLoader,
  type OnDemandFontLoaderOptions,
  type OnDemandFontLoadResult,
  type ParagraphFontRequirement,
  type UnicodeRange,
} from "./internal/on-demand-font-loader.js";
export type { FontAssetInput } from "@soeditor/render-kernel";
