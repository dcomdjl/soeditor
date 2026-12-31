import { $restoreEditorState } from "@lexical/utils";
import { SCROLL_CANVAS_SOURCE_INTO_VIEW_COMMAND } from "@soeditor/surface-canvas/extension";

import {
  $addUpdateTag,
  $createRangeSelection,
  $getEditor,
  $getNodeByKey,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  $setSelection,
  COMMAND_PRIORITY_LOW,
  CONTROLLED_TEXT_INSERTION_COMMAND,
  HISTORIC_TAG,
  HISTORY_PUSH_TAG,
  SKIP_COLLAB_TAG,
  SKIP_DOM_SELECTION_TAG,
  isCurrentlyReadOnlyMode,
  type EditorState,
  type LexicalEditor,
  type RangeSelection,
} from "lexical";

import { findSearchMatches } from "./search-index.js";
import {
  MAX_SEARCH_REPLACEMENT_LENGTH,
  normalizeSearchQuery,
  normalizeSearchNavigationOptions,
  normalizeSearchReplaceOptions,
  normalizeSearchMutationOptions,
} from "../model/options.js";
import type {
  SearchMatch,
  SearchMutationOptions,
  SearchNavigationOptions,
  SearchOutput,
  SearchQueryOptions,
  SearchReplaceOptions,
  SearchReplaceResult,
  SearchSnapshot,
} from "../model/types.js";

export const SEARCH_NAVIGATION_TAG = "soeditor-search-navigation";

export interface SearchController {
  readonly output: SearchOutput;
  attach(editor: LexicalEditor, maxMatches: number): () => void;
}

interface SearchSession {
  readonly editor: LexicalEditor;
  readonly maxMatches: number;
  dispose(): void;
}

interface SearchSubscription {
  active: boolean;
  readonly listener: () => void;
}

export function createSearchController(): SearchController {
  let snapshot = emptySnapshot(0);
  let session: SearchSession | null = null;
  let disposed = false;
  let lastComputedRevision = -1;
  const listeners = new Set<SearchSubscription>();

  const publish = (next: SearchSnapshot): SearchSnapshot => {
    snapshot = next;
    for (const subscription of [...listeners]) {
      if (
        snapshot !== next ||
        !subscription.active ||
        !listeners.has(subscription)
      ) {
        if (snapshot !== next) {
          // A listener synchronously published a newer revision. The nested
          // publication already notified current subscribers, so the obsolete
          // outer delivery must not emit a duplicate stale tail.
          break;
        }
        continue;
      }
      try {
        subscription.listener();
      } catch {
        // Search observers are read-only consumers. A host listener cannot
        // break editor updates, replacement transactions, or Surface paint
        // invalidation for the remaining subscribers.
      }
      if (snapshot !== next) {
        break;
      }
    }
    return snapshot;
  };

  const requireSession = (): SearchSession => {
    if (session === null || disposed) {
      throw new Error(
        "@soeditor/search output is not attached to a live editor",
      );
    }
    return session;
  };

  const prepareMutation = (): SearchSession => {
    const current = requireSession();
    assertStandaloneMutation();
    // Flush pending source changes through Lexical's public commit boundary,
    // so whole-word/lookaround eligibility is never tested against old text.
    current.editor.read(() => {});
    return requireSession();
  };

  const recompute = (
    editorState: EditorState,
    resetActive: boolean,
    query = snapshot.query,
    options = snapshot.options,
  ): SearchSnapshot => {
    const currentSession = requireSession();
    const result = findSearchMatches(
      editorState,
      query,
      options,
      currentSession.maxMatches,
    );
    let activeIndex = -1;
    if (result.matches.length > 0) {
      if (resetActive) {
        activeIndex = 0;
      } else {
        const activeId = snapshot.activeMatch?.id;
        const preserved =
          activeId === undefined
            ? -1
            : result.matches.findIndex((match) => match.id === activeId);
        activeIndex =
          preserved >= 0
            ? preserved
            : Math.min(
                Math.max(snapshot.activeIndex, 0),
                result.matches.length - 1,
              );
      }
    }
    lastComputedRevision = snapshot.revision + 1;
    return publish(
      freezeSnapshot({
        revision: snapshot.revision + 1,
        query,
        options,
        matches: result.matches,
        activeIndex,
        error: result.error,
        truncated: result.truncated,
      }),
    );
  };

  const selectMatch = (
    match: SearchMatch,
    preserveDOMFocus = false,
  ): boolean => {
    const { editor } = requireSession();
    let selected = false;
    updateSynchronously(
      editor,
      () => {
        const selection = $createLiveMatchSelection(match);
        if (selection === null) {
          return;
        }
        $setSelection(selection);
        selected = true;
      },
      SEARCH_NAVIGATION_TAG,
      preserveDOMFocus,
    );
    return selected;
  };

  const activate = (
    index: number,
    options: Required<SearchNavigationOptions>,
  ): SearchMatch => {
    const { editor } = requireSession();
    if (
      !Number.isSafeInteger(index) ||
      index < 0 ||
      index >= snapshot.matches.length
    ) {
      throw new RangeError(
        `@soeditor/search active index ${String(index)} is outside the current match set`,
      );
    }
    const match = snapshot.matches[index]!;
    const activationSnapshot = snapshot;
    if (options.select) selectMatch(match, options.preserveDOMFocus);
    if (snapshot !== activationSnapshot) return match;
    if (snapshot.activeIndex !== index) {
      const next = freezeSnapshot({
        revision: snapshot.revision + 1,
        query: snapshot.query,
        options: snapshot.options,
        matches: snapshot.matches,
        activeIndex: index,
        error: snapshot.error,
        truncated: snapshot.truncated,
      });
      publish(next);
    }
    scrollMatchIntoView(editor, match);
    return match;
  };

  const move = (
    delta: -1 | 1,
    options: SearchNavigationOptions | undefined,
  ): SearchMatch | null => {
    requireSession();
    const resolved = normalizeSearchNavigationOptions(options);
    if (resolved.select) prepareMutation();
    const count = snapshot.matches.length;
    if (count === 0) {
      return null;
    }
    const current = snapshot.activeIndex;
    let next = current < 0 ? (delta > 0 ? 0 : count - 1) : current + delta;
    if (next < 0 || next >= count) {
      if (!resolved.wrap) {
        return null;
      }
      next = next < 0 ? count - 1 : 0;
    }
    return activate(next, resolved);
  };

  const output: SearchOutput = Object.freeze({
    getSnapshot(): SearchSnapshot {
      requireSession();
      return snapshot;
    },
    subscribe(listener: () => void): () => void {
      if (typeof listener !== "function") {
        throw new TypeError("@soeditor/search listener must be a function");
      }
      requireSession();
      const subscription: SearchSubscription = {
        active: true,
        listener,
      };
      listeners.add(subscription);
      return () => {
        if (!subscription.active) {
          return;
        }
        subscription.active = false;
        listeners.delete(subscription);
      };
    },
    setQuery(query: string, options?: SearchQueryOptions): SearchSnapshot {
      const currentSession = requireSession();
      const normalized = normalizeSearchQuery(query, options);
      if (
        snapshot.query === normalized.query &&
        snapshot.options.matchCase === normalized.options.matchCase &&
        snapshot.options.wholeWord === normalized.options.wholeWord &&
        snapshot.options.useRegex === normalized.options.useRegex
      )
        return snapshot;
      return recompute(
        currentSession.editor.getEditorState(),
        true,
        normalized.query,
        normalized.options,
      );
    },
    clear(): SearchSnapshot {
      requireSession();
      return publish(emptySnapshot(snapshot.revision + 1));
    },
    refresh(): SearchSnapshot {
      const currentSession = requireSession();
      return recompute(currentSession.editor.getEditorState(), false);
    },
    activate: (index: number, options?: SearchNavigationOptions) => {
      const resolved = normalizeSearchNavigationOptions(options);
      if (resolved.select) prepareMutation();
      return activate(index, resolved);
    },
    next: (options?: SearchNavigationOptions) => move(1, options),
    previous: (options?: SearchNavigationOptions) => move(-1, options),
    selectCurrent(options?: SearchMutationOptions): boolean {
      const resolved = normalizeSearchMutationOptions(options);
      prepareMutation();
      return snapshot.activeMatch === null
        ? false
        : selectMatch(snapshot.activeMatch, resolved.preserveDOMFocus);
    },
    replaceNext(
      replacement: string,
      options?: SearchReplaceOptions,
    ): SearchReplaceResult {
      const resolved = normalizeSearchReplaceOptions(options);
      const normalizedReplacement = normalizeReplacement(replacement);
      const currentSession = prepareMutation();
      const match = snapshot.activeMatch;
      if (match === null || snapshot.error !== null) {
        return freezeReplaceResult(0, snapshot);
      }
      const requestedSnapshot = snapshot;
      const replacementText = expandReplacement(
        normalizedReplacement,
        match,
        snapshot.options.useRegex,
      );
      const replacedCount = replaceMatches(
        currentSession.editor,
        [{ match, replacement: replacementText }],
        resolved.preserveDOMFocus,
      );
      if (replacedCount === 0) {
        return freezeReplaceResult(0, snapshot);
      }
      const nextSnapshot = snapshot;
      if (
        nextSnapshot.matches.length > 0 &&
        nextSnapshot.query === requestedSnapshot.query &&
        nextSnapshot.options === requestedSnapshot.options &&
        (nextSnapshot === requestedSnapshot ||
          (nextSnapshot.revision === lastComputedRevision &&
            lastComputedRevision === requestedSnapshot.revision + 1))
      ) {
        const nextIndex = currentSession.editor.read("latest", () => {
          const selection = $getSelection();
          if (!$isRangeSelection(selection)) return -1;
          const point = $createRangeSelection().anchor;
          return nextSnapshot.matches.findIndex((candidate) => {
            point.set(candidate.anchor.key, candidate.anchor.offset, "text");
            return !point.isBefore(selection.focus);
          });
        });
        activate(nextIndex < 0 ? 0 : nextIndex, {
          select: resolved.select,
          wrap: true,
          preserveDOMFocus: resolved.preserveDOMFocus,
        });
      }
      return freezeReplaceResult(1, snapshot);
    },
    replaceAll(
      replacement: string,
      options?: SearchMutationOptions,
    ): SearchReplaceResult {
      const resolved = normalizeSearchMutationOptions(options);
      const normalizedReplacement = normalizeReplacement(replacement);
      const currentSession = prepareMutation();
      if (
        snapshot.matches.length === 0 ||
        snapshot.error !== null ||
        snapshot.truncated
      ) {
        return freezeReplaceResult(0, snapshot);
      }
      const replacements = snapshot.matches.map((match) => ({
        match,
        replacement: expandReplacement(
          normalizedReplacement,
          match,
          snapshot.options.useRegex,
        ),
      }));
      const replacedCount = replaceMatches(
        currentSession.editor,
        replacements,
        resolved.preserveDOMFocus,
      );
      return freezeReplaceResult(replacedCount, snapshot);
    },
  });

  return Object.freeze({
    output,
    attach(editor: LexicalEditor, maxMatches: number): () => void {
      if (disposed || session !== null) {
        throw new Error(
          "@soeditor/search controller can attach to exactly one live editor",
        );
      }
      let active = true;
      const unregister = editor.registerUpdateListener(
        ({ dirtyElements, dirtyLeaves, editorState }) => {
          if (
            !active ||
            snapshot.query.length === 0 ||
            (dirtyElements.size === 0 && dirtyLeaves.size === 0)
          ) {
            return;
          }
          recompute(editorState, false);
        },
      );
      session = {
        editor,
        maxMatches,
        dispose() {
          if (!active) {
            return;
          }
          active = false;
          unregister();
        },
      };
      return () => {
        if (session === null) {
          return;
        }
        session.dispose();
        session = null;
        disposed = true;
        for (const subscription of listeners) {
          subscription.active = false;
        }
        listeners.clear();
        snapshot = emptySnapshot(snapshot.revision + 1);
      };
    },
  });
}

function scrollMatchIntoView(editor: LexicalEditor, match: SearchMatch): void {
  const scrolledCanvas = editor.dispatchCommand(
    SCROLL_CANVAS_SOURCE_INTO_VIEW_COMMAND,
    {
      range: {
        anchor: { ...match.anchor, type: "text" },
        focus: { ...match.focus, type: "text" },
      },
      block: "nearest",
      inline: "nearest",
    },
  );
  if (scrolledCanvas || editor.getRootElement() === null) {
    return;
  }
  const element = editor.getElementByKey(match.anchor.key);
  if (element !== null && typeof element.scrollIntoView === "function") {
    element.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
}

function emptySnapshot(revision: number): SearchSnapshot {
  return Object.freeze({
    revision,
    query: "",
    options: Object.freeze({
      matchCase: false,
      wholeWord: false,
      useRegex: false,
    }),
    matches: Object.freeze([]),
    activeIndex: -1,
    activeMatch: null,
    error: null,
    truncated: false,
  });
}

function freezeSnapshot(input: {
  readonly revision: number;
  readonly query: string;
  readonly options: SearchSnapshot["options"];
  readonly matches: readonly SearchMatch[];
  readonly activeIndex: number;
  readonly error: SearchSnapshot["error"];
  readonly truncated: boolean;
}): SearchSnapshot {
  return Object.freeze({
    ...input,
    activeMatch:
      input.activeIndex < 0 ? null : (input.matches[input.activeIndex] ?? null),
  });
}

function $createLiveMatchSelection(
  match: SearchMatch,
  replacing = false,
): RangeSelection | null {
  const anchor = $getNodeByKey(match.anchor.key);
  const focus = $getNodeByKey(match.focus.key);
  if (
    !$isTextNode(anchor) ||
    !$isTextNode(focus) ||
    !anchor.isAttached() ||
    !focus.isAttached() ||
    (replacing &&
      (anchor.isToken() || anchor.isSegmented()) &&
      match.anchor.offset !== 0) ||
    (replacing &&
      (focus.isToken() || focus.isSegmented()) &&
      match.focus.offset !== focus.getTextContentSize()) ||
    match.anchor.offset > anchor.getTextContentSize() ||
    match.focus.offset > focus.getTextContentSize()
  ) {
    return null;
  }
  const selection = $createRangeSelection();
  selection.anchor.set(
    match.anchor.key,
    match.anchor.offset,
    match.anchor.type,
  );
  selection.focus.set(match.focus.key, match.focus.offset, match.focus.type);
  return selection.getTextContent() === match.text ? selection : null;
}

function replaceMatches(
  editor: LexicalEditor,
  replacements: readonly Readonly<{
    match: SearchMatch;
    replacement: string;
  }>[],
  preserveDOMFocus = false,
): number {
  const previousState = editor.getEditorState();
  let replacedCount = 0;
  let currentInsertion: Readonly<{
    selection: RangeSelection;
    text: string;
  }> | null = null;
  let accepted = false;
  // Product policies run before this operation-scoped sink. It also supplies
  // the normal insertion in headless editors without a RichText handler.
  const unregisterInsertion = editor.registerCommand(
    CONTROLLED_TEXT_INSERTION_COMMAND,
    (text) => {
      const request = currentInsertion;
      if (
        request === null ||
        text !== request.text ||
        $getSelection() !== request.selection
      )
        return false;
      request.selection.insertText(request.text);
      accepted = true;
      return true;
    },
    COMMAND_PRIORITY_LOW,
  );
  try {
    updateSynchronously(
      editor,
      () => {
        if (
          !editor.isEditable() ||
          replacements.some(
            ({ match }) => $createLiveMatchSelection(match, true) === null,
          )
        )
          return;
        for (let index = replacements.length - 1; index >= 0; index -= 1) {
          const entry = replacements[index]!;
          const selection = $createLiveMatchSelection(entry.match, true);
          if (selection === null) {
            throw new Error("@soeditor/search replacement range became stale");
          }
          $setSelection(selection);
          accepted = false;
          currentInsertion = { selection, text: entry.replacement };
          try {
            editor.dispatchCommand(
              CONTROLLED_TEXT_INSERTION_COMMAND,
              entry.replacement,
            );
          } finally {
            currentInsertion = null;
          }
          if (!accepted) {
            // A consumed command may be a veto or a custom insertion. Without
            // our receipt neither is reported as success. Restore the entire
            // candidate, including preceding replacements and selection, before
            // any update listener or collaboration binding can see it.
            $restoreEditorState(editor, previousState);
            $addUpdateTag(HISTORIC_TAG);
            $addUpdateTag(SKIP_COLLAB_TAG);
            $addUpdateTag(SKIP_DOM_SELECTION_TAG);
            replacedCount = 0;
            return;
          }
          replacedCount += 1;
        }
      },
      HISTORY_PUSH_TAG,
      preserveDOMFocus,
    );
  } finally {
    currentInsertion = null;
    unregisterInsertion();
  }
  // A host may consume a transform error through onError; only a committed
  // state may be reported as replaced, never a rolled-back candidate.
  return editor.getEditorState() === previousState ? 0 : replacedCount;
}

function assertStandaloneMutation(): void {
  let active = isCurrentlyReadOnlyMode();
  try {
    $getEditor();
    active = true;
  } catch {
    /* No active Lexical context. */
  }
  if (active) {
    throw new Error(
      "Search navigation and replacement must run outside a Lexical read/update context",
    );
  }
}

function updateSynchronously(
  editor: LexicalEditor,
  operation: () => void,
  tag: string,
  preserveDOMFocus = false,
): void {
  assertStandaloneMutation();
  let allowed = true;
  let invoked = false;
  try {
    editor.update(
      () => {
        if (!allowed) return;
        invoked = true;
        operation();
      },
      {
        discrete: true,
        tag: preserveDOMFocus ? [tag, SKIP_DOM_SELECTION_TAG] : tag,
      },
    );
  } finally {
    // Update listeners may enqueue even without an active $getEditor context.
    // Such callbacks must never mutate after this synchronous API has returned.
    allowed = false;
  }
  if (!invoked) {
    throw new Error(
      "Search navigation and replacement must run outside a Lexical commit listener",
    );
  }
}

function normalizeReplacement(replacement: string): string {
  if (typeof replacement !== "string") {
    throw new TypeError("@soeditor/search replacement must be a string");
  }
  if (replacement.length > MAX_SEARCH_REPLACEMENT_LENGTH) {
    throw new TypeError(
      `@soeditor/search replacement must contain at most ${MAX_SEARCH_REPLACEMENT_LENGTH} UTF-16 code units`,
    );
  }
  return replacement;
}

function expandReplacement(
  template: string,
  match: SearchMatch,
  useRegex: boolean,
): string {
  if (!useRegex) {
    return template;
  }
  return template.replace(
    /\$\$|\$&|\$(\d{1,2})|\$<([^>]+)>/gu,
    (
      token,
      captureIndex: string | undefined,
      captureName: string | undefined,
    ) => {
      if (token === "$$") {
        return "$";
      }
      if (token === "$&") {
        return match.text;
      }
      if (captureIndex !== undefined) {
        const index = Number(captureIndex);
        if (index > 0 && index <= match.captures.length)
          return match.captures[index - 1] ?? "";
        const first = Number(captureIndex[0]);
        return captureIndex.length === 2 &&
          first > 0 &&
          first <= match.captures.length
          ? (match.captures[first - 1] ?? "") + captureIndex[1]
          : token;
      }
      if (captureName !== undefined && match.namedCaptures !== null) {
        return Object.hasOwn(match.namedCaptures, captureName)
          ? (match.namedCaptures[captureName] ?? "")
          : "";
      }
      return token;
    },
  );
}

function freezeReplaceResult(
  replacedCount: number,
  snapshot: SearchSnapshot,
): SearchReplaceResult {
  return Object.freeze({ replacedCount, snapshot });
}
