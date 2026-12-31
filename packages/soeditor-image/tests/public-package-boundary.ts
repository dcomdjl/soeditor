import {
  $createImageNode,
  $isImageNode,
  DEFAULT_IMAGE_CONFIG,
  DEFAULT_IMAGE_FIT,
  DEFAULT_IMAGE_HEIGHT,
  DEFAULT_IMAGE_PRESERVE_ASPECT_RATIO,
  DEFAULT_IMAGE_VISUAL_THEME,
  DEFAULT_IMAGE_WIDTH,
  DEFAULT_IMAGE_WRAP_MARGIN,
  IMAGE_BORDER_RADIUS_PRESETS,
  IMAGE_BORDER_WIDTH_PRESETS,
  IMAGE_FIGURE_SERIALIZATION_VERSION,
  IMAGE_SERIALIZATION_VERSION,
  IMAGE_WRAP_MARGIN_PRESETS,
  INSERT_IMAGE_COMMAND,
  ImageExtension,
  ImageNode,
  RESET_IMAGE_SIZE_COMMAND,
  RESIZE_IMAGE_COMMAND,
  REMOVE_IMAGE_COMMAND,
  SET_IMAGE_ALIGNMENT_COMMAND,
  SET_IMAGE_LAYOUT_COMMAND,
  SET_IMAGE_WRAP_MARGIN_COMMAND,
  UPDATE_IMAGE_COMMAND,
  imageVisualThemeToDomCssVariables,
  mergeImageProperties,
  normalizeImageProperties,
  normalizeImageVisualTheme,
  normalizeImageWrapMargin,
  registerImageEditingPolicy,
  isImageEditingAllowed,
  type ImageEditingPolicy,
  type ImageAlignment,
  type ImageConfig,
  type ImageConfigInput,
  type ImageDefinition,
  type ImageDimensionPolicy,
  type ImageFigurePlacement,
  type ImageFit,
  type ImageLayout,
  type ImageNodeInput,
  type ImageNodePatch,
  type ImageVisualTheme,
  type ImageVisualThemeInput,
  type InsertImagePayload,
  type ResetImageSizePayload,
  type ResizeImagePayload,
  type RemoveImagePayload,
  type SerializedImageNode,
  type SetImageAlignmentPayload,
  type SetImageLayoutPayload,
  type SetImageWrapMarginPayload,
  type UpdateImagePayload,
} from "../src/index.js";

export type ImageSmoke = {
  readonly extension: typeof ImageExtension;
  readonly node: typeof ImageNode;
  readonly create: typeof $createImageNode;
  readonly isImage: typeof $isImageNode;
  readonly insert: typeof INSERT_IMAGE_COMMAND;
  readonly update: typeof UPDATE_IMAGE_COMMAND;
  readonly resize: typeof RESIZE_IMAGE_COMMAND;
  readonly remove: typeof REMOVE_IMAGE_COMMAND;
  readonly removePayload: RemoveImagePayload;
  readonly canEdit: typeof isImageEditingAllowed;
  readonly normalize: typeof normalizeImageProperties;
  readonly merge: typeof mergeImageProperties;
  readonly normalizeTheme: typeof normalizeImageVisualTheme;
  readonly toVariables: typeof imageVisualThemeToDomCssVariables;
  readonly config: ImageConfig;
  readonly defaultConfig: typeof DEFAULT_IMAGE_CONFIG;
  readonly policy: ImageDimensionPolicy;
  readonly registerEditingPolicy: typeof registerImageEditingPolicy;
  readonly editingPolicy: ImageEditingPolicy;
  readonly theme: ImageVisualTheme;
  readonly defaultTheme: typeof DEFAULT_IMAGE_VISUAL_THEME;
  readonly input: ImageNodeInput;
  readonly definition: ImageDefinition;
  readonly patch: ImageNodePatch;
  readonly insertPayload: InsertImagePayload;
  readonly resizePayload: ResizeImagePayload;
  readonly updatePayload: UpdateImagePayload;
  readonly serialized: SerializedImageNode;
  readonly alignment: ImageAlignment;
  readonly resetSize: typeof RESET_IMAGE_SIZE_COMMAND;
  readonly resetSizePayload: ResetImageSizePayload;
  readonly setLayout: typeof SET_IMAGE_LAYOUT_COMMAND;
  readonly setLayoutPayload: SetImageLayoutPayload;
  readonly setAlignment: typeof SET_IMAGE_ALIGNMENT_COMMAND;
  readonly setAlignmentPayload: SetImageAlignmentPayload;
  readonly setWrapMargin: typeof SET_IMAGE_WRAP_MARGIN_COMMAND;
  readonly setWrapMarginPayload: SetImageWrapMarginPayload;
  readonly normalizeWrapMargin: typeof normalizeImageWrapMargin;
  readonly configInput: ImageConfigInput;
  readonly themeInput: ImageVisualThemeInput;
  readonly placement: ImageFigurePlacement;
  readonly wrap: ImageLayout;
  readonly fit: ImageFit;
  readonly defaults: readonly [
    typeof DEFAULT_IMAGE_WIDTH,
    typeof DEFAULT_IMAGE_HEIGHT,
    typeof DEFAULT_IMAGE_FIT,
    typeof DEFAULT_IMAGE_PRESERVE_ASPECT_RATIO,
    typeof DEFAULT_IMAGE_WRAP_MARGIN,
    typeof IMAGE_SERIALIZATION_VERSION,
    typeof IMAGE_FIGURE_SERIALIZATION_VERSION,
    typeof IMAGE_WRAP_MARGIN_PRESETS,
    typeof IMAGE_BORDER_WIDTH_PRESETS,
    typeof IMAGE_BORDER_RADIUS_PRESETS,
  ];
};

export type ImageToolbarSmoke = {
  readonly controller: typeof import("../src/plugins/interaction/index.js").createImageInteractionController;
  readonly host: import("../src/plugins/interaction/index.js").ImageHostAdapter;
  readonly resize: typeof import("../src/plugins/resize/index.js").ImageResizePluginExtension;
  readonly mount: typeof import("../src/ui/dom/index.js").mountImageToolbarDOM;
};

type PublicApi = typeof import("../src/index.js");
type AssertFalse<T extends false> = T;
type HasPublicName<Name extends PropertyKey> =
  Extract<Name, keyof PublicApi> extends never ? false : true;

export type CanvasAdapterIsNotPublic = AssertFalse<
  HasPublicName<"createImageCanvasNodeAdapter">
>;
export type DomInternalsAreNotPublic = AssertFalse<
  HasPublicName<
    "registerImageDOMInteraction" | "applyImageDOMPreview" | "imageDOMTarget"
  >
>;
