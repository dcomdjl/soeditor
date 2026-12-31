export {
  INSERT_IMAGE_COMMAND,
  REMOVE_IMAGE_COMMAND,
  RESET_IMAGE_SIZE_COMMAND,
  RESIZE_IMAGE_COMMAND,
  UPDATE_IMAGE_COMMAND,
} from "./editing/commands.js";
export type {
  InsertImagePayload,
  RemoveImagePayload,
  ResetImageSizePayload,
  ResizeImagePayload,
  UpdateImagePayload,
} from "./editing/commands.js";
export {
  registerImageEditingPolicy,
  isImageEditingAllowed,
} from "./editing/editing-policy.js";
export type {
  ImageEditingAction,
  ImageEditingPolicy,
} from "./editing/editing-policy.js";
export {
  IMAGE_BORDER_COLOR_DOM_ATTRIBUTE,
  IMAGE_BORDER_RADIUS_DOM_ATTRIBUTE,
  IMAGE_BORDER_WIDTH_DOM_ATTRIBUTE,
  IMAGE_CONTENT_DOM_ATTRIBUTE,
  IMAGE_DOM_ATTRIBUTE,
  IMAGE_FIT_DOM_ATTRIBUTE,
  IMAGE_NATURAL_HEIGHT_DOM_ATTRIBUTE,
  IMAGE_NATURAL_WIDTH_DOM_ATTRIBUTE,
  IMAGE_PRESERVE_ASPECT_RATIO_DOM_ATTRIBUTE,
  SOEDITOR_IMAGE_DOM_CLASS_NAME,
} from "./document/image-dom.js";
export {
  $createImageNode,
  $isImageNode,
  ImageNode,
} from "./document/image-node.js";
export type { SerializedImageNode } from "./document/image-node.js";
export {
  ImageImportRules,
  IMAGE_HTML_IMPORT_ATTRIBUTES,
} from "./document/image-import-rules.js";
export { DEFAULT_IMAGE_CONFIG, ImageExtension } from "./extension.js";
export type { ImageConfig, ImageConfigInput } from "./extension.js";
export {
  DEFAULT_IMAGE_FIT,
  DEFAULT_IMAGE_HEIGHT,
  DEFAULT_IMAGE_PRESERVE_ASPECT_RATIO,
  DEFAULT_IMAGE_WIDTH,
  DEFAULT_IMAGE_WRAP_MARGIN,
  IMAGE_BORDER_RADIUS_PRESETS,
  IMAGE_BORDER_WIDTH_PRESETS,
  IMAGE_FIGURE_SERIALIZATION_VERSION,
  IMAGE_SERIALIZATION_VERSION,
  IMAGE_WRAP_MARGIN_PRESETS,
  mergeImageProperties,
  normalizeImageProperties,
  normalizeImageDefinition,
  normalizeImageWrapMargin,
} from "./model/image-definition.js";
export type {
  ImageAlignment,
  ImageAsset,
  ImageDefinition,
  ImageFigurePlacement,
  ImageFit,
  ImageFrame,
  ImageLayout,
  ImageNodeInput,
  ImageNodePatch,
  ImageProperties,
  ImageWidthUnit,
} from "./model/image-definition.js";
export type { ImageDimensionPolicy } from "./model/image-dimension-policy.js";
export { imageVisualThemeToDomCssVariables } from "./presentation/render-plan.js";
export {
  DEFAULT_IMAGE_VISUAL_THEME,
  normalizeImageVisualTheme,
} from "./presentation/visual-theme.js";
export type {
  ImageVisualTheme,
  ImageVisualThemeInput,
} from "./presentation/visual-theme.js";
export {
  $createImageFigureNode,
  $createImageCaptionNode,
  $isImageFigureNode,
  $isImageCaptionNode,
  ImageFigureNode,
  ImageCaptionNode,
} from "./document/image-figure-node.js";
export type { SerializedImageFigureNode } from "./document/image-figure-node.js";
export {
  SET_IMAGE_LAYOUT_COMMAND,
  SET_IMAGE_ALIGNMENT_COMMAND,
  SET_IMAGE_WRAP_MARGIN_COMMAND,
  TOGGLE_IMAGE_CAPTION_COMMAND,
  SET_IMAGE_CAPTION_VISIBILITY_COMMAND,
} from "./editing/layout.js";
export type {
  SetImageAlignmentPayload,
  SetImageLayoutPayload,
  SetImageWrapMarginPayload,
} from "./editing/layout.js";
