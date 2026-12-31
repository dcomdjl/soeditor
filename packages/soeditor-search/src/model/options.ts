import type {
  ResolvedSearchQueryOptions,
  SearchQueryOptions,
  SearchNavigationOptions,
  SearchReplaceOptions,
  SearchMutationOptions,
} from "./types.js";
import { assertSearchPlainRecord } from "./validation.js";

export const MAX_SEARCH_QUERY_LENGTH = 2_048;
export const MAX_SEARCH_REPLACEMENT_LENGTH = 32_768;

export const DEFAULT_SEARCH_QUERY_OPTIONS: ResolvedSearchQueryOptions =
  Object.freeze({
    matchCase: false,
    wholeWord: false,
    useRegex: false,
  });

export function normalizeSearchQuery(
  query: string,
  options: SearchQueryOptions | undefined,
): Readonly<{
  query: string;
  options: ResolvedSearchQueryOptions;
}> {
  if (typeof query !== "string") {
    throw new TypeError("@soeditor/search query must be a string");
  }
  if (query.length > MAX_SEARCH_QUERY_LENGTH) {
    throw new TypeError(
      `@soeditor/search query must contain at most ${MAX_SEARCH_QUERY_LENGTH} UTF-16 code units`,
    );
  }
  if (options !== undefined) {
    assertSearchPlainRecord(options, "options", [
      "matchCase",
      "wholeWord",
      "useRegex",
    ]);
  }
  const matchCase =
    options?.matchCase === undefined ? false : options.matchCase;
  const wholeWord =
    options?.wholeWord === undefined ? false : options.wholeWord;
  const useRegex = options?.useRegex === undefined ? false : options.useRegex;
  if (typeof matchCase !== "boolean") {
    throw new TypeError("@soeditor/search matchCase must be boolean");
  }
  if (typeof wholeWord !== "boolean") {
    throw new TypeError("@soeditor/search wholeWord must be boolean");
  }
  if (typeof useRegex !== "boolean") {
    throw new TypeError("@soeditor/search useRegex must be boolean");
  }
  return Object.freeze({
    query,
    options: Object.freeze({ matchCase, wholeWord, useRegex }),
  });
}

export function normalizeSearchNavigationOptions(
  options?: SearchNavigationOptions,
): Required<SearchNavigationOptions> {
  if (options !== undefined)
    assertSearchPlainRecord(options, "navigation options", [
      "select",
      "wrap",
      "preserveDOMFocus",
    ]);
  return {
    select: optionBoolean(options?.select, "select"),
    wrap: optionBoolean(options?.wrap, "wrap"),
    preserveDOMFocus: optionBoolean(
      options?.preserveDOMFocus,
      "preserveDOMFocus",
      false,
    ),
  };
}

export function normalizeSearchReplaceOptions(
  options?: SearchReplaceOptions,
): Required<SearchReplaceOptions> {
  if (options !== undefined)
    assertSearchPlainRecord(options, "replacement options", [
      "select",
      "preserveDOMFocus",
    ]);
  return {
    select: optionBoolean(options?.select, "select"),
    preserveDOMFocus: optionBoolean(
      options?.preserveDOMFocus,
      "preserveDOMFocus",
      false,
    ),
  };
}

export function normalizeSearchMutationOptions(
  options?: SearchMutationOptions,
): Required<SearchMutationOptions> {
  if (options !== undefined)
    assertSearchPlainRecord(options, "mutation options", ["preserveDOMFocus"]);
  return {
    preserveDOMFocus: optionBoolean(
      options?.preserveDOMFocus,
      "preserveDOMFocus",
      false,
    ),
  };
}

function optionBoolean(value: unknown, name: string, fallback = true): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean")
    throw new TypeError(`@soeditor/search ${name} must be boolean`);
  return value;
}
