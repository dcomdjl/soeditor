import {
  $getLinkSnapshot,
  $toggleLink,
  DEFAULT_LINK_VISUAL_THEME,
  LinkExtension,
  LinkNode,
  linkSnapshotsEqual,
  linkVisualThemeToDomCssVariables,
  TOGGLE_LINK_COMMAND,
  UNWRAP_LINK_COMMAND,
  UPDATE_LINK_COMMAND,
  type LinkAttributes,
  type LinkConfig,
  type LinkSnapshot,
  type LinkVisualTheme,
  type LinkVisualThemeInput,
  type SerializedLinkNode,
  type UnwrapLinkPayload,
  type UpdateLinkPayload,
} from "../src/index.js";

export type LinkSmoke = {
  readonly extension: typeof LinkExtension;
  readonly node: typeof LinkNode;
  readonly toggleCommand: typeof TOGGLE_LINK_COMMAND;
  readonly toggleHelper: typeof $toggleLink;
  readonly updateCommand: typeof UPDATE_LINK_COMMAND;
  readonly unwrapCommand: typeof UNWRAP_LINK_COMMAND;
  readonly getSnapshot: typeof $getLinkSnapshot;
  readonly snapshotsEqual: typeof linkSnapshotsEqual;
  readonly defaultVisualTheme: typeof DEFAULT_LINK_VISUAL_THEME;
  readonly toDomCssVariables: typeof linkVisualThemeToDomCssVariables;
  readonly config: LinkConfig;
  readonly attributes: LinkAttributes;
  readonly serialized: SerializedLinkNode;
  readonly snapshot: LinkSnapshot;
  readonly updatePayload: UpdateLinkPayload;
  readonly unwrapPayload: UnwrapLinkPayload;
  readonly visualTheme: LinkVisualTheme;
  readonly visualThemeInput: LinkVisualThemeInput;
};

type PublicApi = typeof import("../src/index.js");
type AssertFalse<T extends false> = T;
type HasPublicName<Name extends PropertyKey> =
  Extract<Name, keyof PublicApi> extends never ? false : true;

export type AutoLinkNodeIsNotPublic = AssertFalse<
  "AutoLinkNode" extends keyof PublicApi ? true : false
>;
export type CreateAutoLinkNodeIsNotPublic = AssertFalse<
  "$createAutoLinkNode" extends keyof PublicApi ? true : false
>;
export type IsAutoLinkNodeIsNotPublic = AssertFalse<
  "$isAutoLinkNode" extends keyof PublicApi ? true : false
>;
export type CanvasAdapterFactoryIsNotPublic = AssertFalse<
  "createLinkCanvasNodeAdapter" extends keyof PublicApi ? true : false
>;
export type ManualThemeAssemblyIsNotPublic = AssertFalse<
  HasPublicName<"createLinkDomTheme" | "SOEDITOR_LINK_DOM_CLASS_NAME">
>;
export type NormalizerIsNotPublic = AssertFalse<
  HasPublicName<"normalizeLinkVisualTheme">
>;
export type CompatibilityExtensionAliasIsNotPublic = AssertFalse<
  "SoeditorLinkExtension" extends keyof PublicApi ? true : false
>;
