export {
  DEFAULT_SEARCH_CONFIG,
  getSearchOutput,
  SearchExtension,
} from "./extension.js";
export type { SearchConfig } from "./extension.js";
export {
  DEFAULT_SEARCH_QUERY_OPTIONS,
  MAX_SEARCH_QUERY_LENGTH,
  MAX_SEARCH_REPLACEMENT_LENGTH,
} from "./model/options.js";
export type {
  ResolvedSearchQueryOptions,
  SearchLogicalPoint,
  SearchMatch,
  SearchMutationOptions,
  SearchNavigationOptions,
  SearchOutput,
  SearchQueryError,
  SearchQueryErrorCode,
  SearchQueryOptions,
  SearchReplaceOptions,
  SearchReplaceResult,
  SearchSnapshot,
} from "./model/types.js";
export {
  DEFAULT_SEARCH_VISUAL_THEME,
  normalizeSearchVisualTheme,
} from "./presentation/visual-theme.js";
export type { SearchVisualTheme } from "./presentation/visual-theme.js";
