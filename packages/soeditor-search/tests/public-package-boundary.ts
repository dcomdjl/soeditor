import {
  DEFAULT_SEARCH_CONFIG,
  DEFAULT_SEARCH_QUERY_OPTIONS,
  DEFAULT_SEARCH_VISUAL_THEME,
  getSearchOutput,
  MAX_SEARCH_QUERY_LENGTH,
  MAX_SEARCH_REPLACEMENT_LENGTH,
  normalizeSearchVisualTheme,
  SearchExtension,
  type ResolvedSearchQueryOptions,
  type SearchConfig,
  type SearchLogicalPoint,
  type SearchMatch,
  type SearchMutationOptions,
  type SearchNavigationOptions,
  type SearchOutput,
  type SearchQueryError,
  type SearchQueryOptions,
  type SearchReplaceOptions,
  type SearchReplaceResult,
  type SearchSnapshot,
  type SearchVisualTheme,
} from "../src/index.js";

export type SearchSmoke = {
  readonly config: SearchConfig;
  readonly logicalPoint: SearchLogicalPoint;
  readonly match: SearchMatch;
  readonly navigation: SearchNavigationOptions;
  readonly output: SearchOutput;
  readonly queryError: SearchQueryError | null;
  readonly query: SearchQueryOptions;
  readonly replaceOptions: SearchReplaceOptions;
  readonly replaceResult: SearchReplaceResult;
  readonly resolvedQuery: ResolvedSearchQueryOptions;
  readonly snapshot: SearchSnapshot;
  readonly theme: SearchVisualTheme;
};

void [
  DEFAULT_SEARCH_CONFIG,
  DEFAULT_SEARCH_QUERY_OPTIONS,
  DEFAULT_SEARCH_VISUAL_THEME,
  MAX_SEARCH_QUERY_LENGTH,
  MAX_SEARCH_REPLACEMENT_LENGTH,
  SearchExtension,
  getSearchOutput,
  normalizeSearchVisualTheme,
];

type PublicApi = typeof import("../src/index.js");
type AssertFalse<T extends false> = T;

export type InternalIndexerIsNotPublic = AssertFalse<
  "findSearchMatches" extends keyof PublicApi ? true : false
>;
export type CanvasSourceFactoryIsNotPublic = AssertFalse<
  "createCanvasSearchRangeSource" extends keyof PublicApi ? true : false
>;

export type { SearchPanelOptions } from "../src/ui/dom/index.js";
export { mountSearchPanel } from "../src/ui/dom/index.js";
export type SearchFocusOptions = SearchMutationOptions;
