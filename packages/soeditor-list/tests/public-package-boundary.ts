import {
  DEFAULT_LIST_PRESENTATION_METRICS,
  DEFAULT_LIST_VISUAL_THEME,
  ListExtension,
  ListItemNode,
  ListNode,
  SET_LIST_TYPE_COMMAND,
  TOGGLE_CHECK_LIST_ITEM_COMMAND,
  UNWRAP_LIST_COMMAND,
  getListRenderPlan,
  listVisualThemeToDomCssVariables,
} from "../src/index.js";
import type {
  ListChecklistVisualTheme,
  ListChecklistVisualThemeInput,
  ListConfig,
  ListNormalizedPoint,
  ListPresentationMetrics,
  ListPresentationMetricsInput,
  ListRenderPlan,
  ListVisualTheme,
  ListVisualThemeInput,
  SetListTypePayload,
  ToggleCheckListItemPayload,
  UnwrapListPayload,
} from "../src/index.js";

export type ListSmoke = {
  readonly extension: typeof ListExtension;
  readonly listNode: typeof ListNode;
  readonly listItemNode: typeof ListItemNode;
  readonly toggleCommand: typeof TOGGLE_CHECK_LIST_ITEM_COMMAND;
  readonly setListTypeCommand: typeof SET_LIST_TYPE_COMMAND;
  readonly unwrapCommand: typeof UNWRAP_LIST_COMMAND;
  readonly getRenderPlan: typeof getListRenderPlan;
  readonly defaultMetrics: typeof DEFAULT_LIST_PRESENTATION_METRICS;
  readonly defaultVisualTheme: typeof DEFAULT_LIST_VISUAL_THEME;
  readonly toDomCssVariables: typeof listVisualThemeToDomCssVariables;
  readonly config: ListConfig;
  readonly visualTheme: ListVisualTheme;
  readonly visualThemeInput: ListVisualThemeInput;
  readonly checklistTheme: ListChecklistVisualTheme;
  readonly checklistThemeInput: ListChecklistVisualThemeInput;
  readonly metrics: ListPresentationMetrics;
  readonly metricsInput: ListPresentationMetricsInput;
  readonly point: ListNormalizedPoint;
  readonly renderPlan: ListRenderPlan;
  readonly togglePayload: ToggleCheckListItemPayload;
  readonly setListTypePayload: SetListTypePayload;
  readonly unwrapPayload: UnwrapListPayload;
};

type PublicApi = typeof import("../src/index.js");
type AssertFalse<T extends false> = T;
type HasPublicName<Name extends PropertyKey> =
  Extract<Name, keyof PublicApi> extends never ? false : true;

export type CanvasAdaptersAreNotPublic = AssertFalse<
  HasPublicName<"ListCanvasNodeAdapter" | "ListItemCanvasNodeAdapter">
>;
export type ManualRegistrationIsNotPublic = AssertFalse<
  HasPublicName<
    | "$handleListInsertParagraph"
    | "registerCheckList"
    | "registerList"
    | "registerListStrictIndentTransform"
    | "registerListMarkerCommands"
  >
>;
export type ManualThemeAssemblyIsNotPublic = AssertFalse<
  HasPublicName<"createListDomTheme" | "SOEDITOR_LIST_DOM_CLASS_NAMES">
>;
export type NormalizerIsNotPublic = AssertFalse<
  HasPublicName<"normalizeListVisualTheme">
>;
export type CompatibilityExtensionAliasIsNotPublic = AssertFalse<
  HasPublicName<"SoeditorListExtension">
>;
