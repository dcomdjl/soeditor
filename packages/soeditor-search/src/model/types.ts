import type { NodeKey } from "lexical";

/** One live logical point in the Lexical document. Offsets use UTF-16 units. */
export interface SearchLogicalPoint {
  readonly key: NodeKey;
  readonly offset: number;
  readonly type: "text";
}

/** One source-backed text match in document order. */
export interface SearchMatch {
  readonly id: string;
  readonly text: string;
  readonly anchor: SearchLogicalPoint;
  readonly focus: SearchLogicalPoint;
  /** Positional captures used by regular-expression replacement. */
  readonly captures: readonly (string | null)[];
  /** Named captures used by regular-expression replacement. */
  readonly namedCaptures: Readonly<Record<string, string | null>> | null;
}

/** Input options for literal or regular-expression search. */
export interface SearchQueryOptions {
  /** Defaults to false, matching browser find behavior. */
  readonly matchCase?: boolean;
  /** Require Unicode word-character boundaries around every match. */
  readonly wholeWord?: boolean;
  /** Interpret `query` as a JavaScript Unicode regular expression. */
  readonly useRegex?: boolean;
}

/** Fully resolved query options published in every snapshot. */
export interface ResolvedSearchQueryOptions {
  readonly matchCase: boolean;
  readonly wholeWord: boolean;
  readonly useRegex: boolean;
}

export type SearchQueryErrorCode =
  "INVALID_REGULAR_EXPRESSION" | "ZERO_LENGTH_REGULAR_EXPRESSION";

/** A query error is transient UI state and never enters EditorState. */
export interface SearchQueryError {
  readonly code: SearchQueryErrorCode;
  readonly message: string;
}

export interface SearchSnapshot {
  readonly revision: number;
  readonly query: string;
  readonly options: ResolvedSearchQueryOptions;
  readonly matches: readonly SearchMatch[];
  readonly activeIndex: number;
  readonly activeMatch: SearchMatch | null;
  readonly error: SearchQueryError | null;
  /** True when the configured result budget omitted additional matches. */
  readonly truncated: boolean;
}

export interface SearchMutationOptions {
  /** Keep native focus/selection in the host UI while updating logical selection. Default false. */
  readonly preserveDOMFocus?: boolean;
}

export interface SearchNavigationOptions extends SearchMutationOptions {
  /** Replace the Lexical RangeSelection with the activated match. Default true. */
  readonly select?: boolean;
  /** Move from the final result to the first (or vice versa). Default true. */
  readonly wrap?: boolean;
}

export interface SearchReplaceOptions extends SearchMutationOptions {
  /** Select the next active match after replacing. Default true. */
  readonly select?: boolean;
}

export interface SearchReplaceResult {
  readonly replacedCount: number;
  readonly snapshot: SearchSnapshot;
}

/** Editor-lifetime, Surface-neutral search controller exposed by the Extension. */
export interface SearchOutput {
  /** Requires a live attached editor; throws after editor disposal. */
  getSnapshot(): SearchSnapshot;
  /** Each call creates an independent, idempotently releasable observer lease. */
  subscribe(listener: () => void): () => void;
  setQuery(query: string, options?: SearchQueryOptions): SearchSnapshot;
  clear(): SearchSnapshot;
  refresh(): SearchSnapshot;
  activate(index: number, options?: SearchNavigationOptions): SearchMatch;
  next(options?: SearchNavigationOptions): SearchMatch | null;
  previous(options?: SearchNavigationOptions): SearchMatch | null;
  selectCurrent(options?: SearchMutationOptions): boolean;
  replaceNext(
    replacement: string,
    options?: SearchReplaceOptions,
  ): SearchReplaceResult;
  replaceAll(
    replacement: string,
    options?: SearchMutationOptions,
  ): SearchReplaceResult;
}
