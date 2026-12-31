export {
  $createLinkNode,
  $isLinkNode,
  $toggleLink,
  LinkNode,
  TOGGLE_LINK_COMMAND,
} from "@lexical/link";
export type { LinkAttributes, SerializedLinkNode } from "@lexical/link";

export {
  $getLinkSnapshot,
  linkSnapshotsEqual,
} from "./model/link-attributes.js";
export type { LinkSnapshot } from "./model/link-attributes.js";

export {
  UNWRAP_LINK_COMMAND,
  UPDATE_LINK_COMMAND,
} from "./editing/commands.js";
export type {
  UnwrapLinkPayload,
  UpdateLinkPayload,
} from "./editing/commands.js";

export { LinkExtension } from "./extension.js";
export type { LinkConfig } from "./extension.js";

export {
  DEFAULT_LINK_VISUAL_THEME,
  linkVisualThemeToDomCssVariables,
} from "./presentation/visual-theme.js";
export type {
  LinkVisualTheme,
  LinkVisualThemeInput,
} from "./presentation/visual-theme.js";
