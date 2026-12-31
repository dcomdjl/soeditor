import type { LexicalEditor } from "lexical";

import { getOutlineOutput } from "../../extension.js";
import { isOutlineHeadingLevel } from "../../model/sources.js";
import type {
  OutlineActionResult,
  OutlineEntry,
  OutlineHeadingLevel,
  OutlineLevelStepOptions,
  OutlineMoveDirection,
  OutlineMoveOptions,
  OutlineMovePosition,
  OutlineNavigationOptions,
  OutlineOutput,
  OutlineRemoveOptions,
  OutlineSetLevelOptions,
  OutlineSnapshot,
} from "../../model/types.js";
import {
  DEFAULT_OUTLINE_LABELS,
  buildOutlineViewModel,
  resolveEffectiveActiveKey,
  type OutlineActiveTrackingMode,
  type OutlineLabels,
  type OutlineRenameSession,
  type OutlineViewModel,
  type OutlineViewOptions,
} from "./view-model.js";

export interface OutlineNavigateEvent {
  readonly key: string;
  readonly entry: OutlineEntry;
  readonly options?: OutlineNavigationOptions;
}

export interface OutlineCopyLinkEvent {
  readonly key: string;
  readonly slug: string;
  readonly entry: OutlineEntry;
}

export interface OutlineControllerOptions {
  readonly filterQuery?: string;
  readonly maxLevel?: OutlineHeadingLevel;
  readonly showNumbering?: boolean;
  readonly showDiagnostics?: boolean;
  readonly activeTrackingMode?: OutlineActiveTrackingMode;
  readonly autoExpandActive?: boolean;
  readonly labels?: Partial<OutlineLabels>;
  /** Optional host hook invoked after successful logical navigation (e.g. scroll into view). */
  readonly onNavigate?: (event: OutlineNavigateEvent) => void;
  /** Optional host hook invoked when the user triggers "Copy heading link". */
  readonly onCopyHeadingLink?: (event: OutlineCopyLinkEvent) => boolean | void;
}

export interface OutlineViewOptionsPatch {
  readonly filterQuery?: string;
  readonly maxLevel?: OutlineHeadingLevel;
  readonly showNumbering?: boolean;
  readonly showDiagnostics?: boolean;
  readonly activeTrackingMode?: OutlineActiveTrackingMode;
  readonly autoExpandActive?: boolean;
  readonly labels?: Partial<OutlineLabels>;
}

export interface OutlineControllerState {
  readonly mounted: boolean;
  readonly disposed: boolean;
  readonly editable: boolean;
  readonly snapshot: OutlineSnapshot;
  readonly view: OutlineViewOptions;
  readonly collapsedKeys: ReadonlySet<string>;
  readonly focusedKey: string | null;
  readonly viewportActiveKey: string | null;
  readonly renameSession: OutlineRenameSession | null;
  readonly viewModel: OutlineViewModel;
}

export interface OutlineController {
  readonly editor: LexicalEditor;
  getState(): OutlineControllerState;
  subscribe(listener: () => void): () => void;
  mount(): () => void;
  dispose(): void;
  setViewOptions(patch: OutlineViewOptionsPatch): void;
  setFilterQuery(query: string): void;
  clearFilter(): void;
  setMaxLevel(level: OutlineHeadingLevel): void;
  setViewportActiveKey(key: string | null): void;
  toggleCollapsed(key: string): boolean;
  setCollapsed(key: string, collapsed: boolean): boolean;
  expandAll(): void;
  collapseAll(): void;
  expandToKey(key: string): boolean;
  focusKey(key: string | null): void;
  focusNext(): string | null;
  focusPrevious(): string | null;
  focusParent(): string | null;
  focusFirstChild(): string | null;
  focusFirst(): string | null;
  focusLast(): string | null;
  /**
   * Apply a tree navigation key. Return the row to focus, null to consume the
   * key without moving focus, or undefined to leave the key to the view.
   */
  handleTreeNavigationKey(key: string): string | null | undefined;
  navigateTo(
    key: string,
    options?: OutlineNavigationOptions,
  ): OutlineActionResult;
  beginRename(key: string): OutlineActionResult;
  updateRenameDraft(text: string): OutlineActionResult;
  commitRename(options?: {
    readonly preserveDOMFocus?: boolean;
  }): OutlineActionResult;
  cancelRename(reason?: string): OutlineActionResult;
  renameHeading(
    key: string,
    text: string,
    options?: {
      readonly expectedText?: string;
      readonly preserveDOMFocus?: boolean;
    },
  ): OutlineActionResult;
  setHeadingLevel(
    key: string,
    level: OutlineHeadingLevel,
    options?: OutlineSetLevelOptions,
  ): OutlineActionResult;
  promoteHeading(
    key: string,
    options?: OutlineLevelStepOptions,
  ): OutlineActionResult;
  demoteHeading(
    key: string,
    options?: OutlineLevelStepOptions,
  ): OutlineActionResult;
  removeHeading(
    key: string,
    options?: OutlineRemoveOptions,
  ): OutlineActionResult;
  moveSection(
    sourceKey: string,
    targetKey: string,
    position: OutlineMovePosition,
    options?: OutlineMoveOptions,
  ): OutlineActionResult;
  moveSectionByStep(
    sourceKey: string,
    direction: OutlineMoveDirection,
    options?: OutlineMoveOptions,
  ): OutlineActionResult;
  copyHeadingLink(key: string): OutlineActionResult;
}

interface ListenerLease {
  readonly listener: () => void;
  active: boolean;
}

function normalizeViewOptions(
  patch: OutlineViewOptionsPatch | undefined,
  previous?: OutlineViewOptions,
): OutlineViewOptions {
  const baseLabels = previous?.labels ?? DEFAULT_OUTLINE_LABELS;
  const labels =
    patch?.labels === undefined
      ? baseLabels
      : Object.freeze({ ...baseLabels, ...patch.labels });

  const maxLevel = patch?.maxLevel ?? previous?.maxLevel ?? 6;
  if (!isOutlineHeadingLevel(maxLevel)) {
    throw new RangeError(
      "@soeditor/outline maxLevel must be an integer between 1 and 6",
    );
  }
  const activeTrackingMode =
    patch?.activeTrackingMode ?? previous?.activeTrackingMode ?? "hybrid";
  if (
    activeTrackingMode !== "selection" &&
    activeTrackingMode !== "viewport" &&
    activeTrackingMode !== "hybrid"
  ) {
    throw new RangeError(
      `@soeditor/outline unsupported activeTrackingMode: ${String(activeTrackingMode)}`,
    );
  }

  return Object.freeze({
    filterQuery: patch?.filterQuery ?? previous?.filterQuery ?? "",
    maxLevel,
    showNumbering: patch?.showNumbering ?? previous?.showNumbering ?? false,
    showDiagnostics:
      patch?.showDiagnostics ?? previous?.showDiagnostics ?? true,
    activeTrackingMode,
    autoExpandActive:
      patch?.autoExpandActive ?? previous?.autoExpandActive ?? true,
    labels,
  });
}

function viewOptionsEqual(
  left: OutlineViewOptions,
  right: OutlineViewOptions,
): boolean {
  return (
    left.filterQuery === right.filterQuery &&
    left.maxLevel === right.maxLevel &&
    left.showNumbering === right.showNumbering &&
    left.showDiagnostics === right.showDiagnostics &&
    left.activeTrackingMode === right.activeTrackingMode &&
    left.autoExpandActive === right.autoExpandActive &&
    left.labels === right.labels
  );
}

/**
 * Framework-agnostic interaction controller for `@soeditor/outline`.
 *
 * Creating a controller has no side effects. Call `mount()` to subscribe to
 * `OutlineOutput` and editor editable-state updates, and call the returned
 * cleanup function to unmount. A controller may be remounted after unmount;
 * `dispose()` is terminal and idempotent.
 */
export function createOutlineController(
  editor: LexicalEditor,
  initialOptions: OutlineControllerOptions = {},
): OutlineController {
  const output: OutlineOutput = getOutlineOutput(editor);
  const onNavigate = initialOptions.onNavigate;
  const onCopyHeadingLink = initialOptions.onCopyHeadingLink;

  let view = normalizeViewOptions(initialOptions);
  let snapshot = output.getSnapshot();
  let editable = editor.isEditable();
  let mounted = false;
  let disposed = false;
  let mountToken = 0;
  let activeUnmount: (() => void) | null = null;
  let renameSessionSeq = 0;
  let collapsedKeys = new Set<string>();
  let focusedKey: string | null =
    snapshot.activeKey ?? snapshot.entries[0]?.key ?? null;
  let viewportActiveKey: string | null = null;
  let renameSession: OutlineRenameSession | null = null;
  let lastSelectionActiveKey: string | null = snapshot.activeKey;
  let stateVersion = 0;
  const leases = new Set<ListenerLease>();

  function buildState(): OutlineControllerState {
    const frozenCollapsed = new Set(collapsedKeys);
    const viewModel = buildOutlineViewModel({
      snapshot,
      editable,
      view,
      collapsedKeys: frozenCollapsed,
      focusedKey,
      viewportActiveKey,
      renameSession,
    });
    return Object.freeze({
      mounted,
      disposed,
      editable,
      snapshot,
      view,
      collapsedKeys: frozenCollapsed,
      focusedKey: viewModel.focusedKey,
      viewportActiveKey,
      renameSession,
      viewModel,
    });
  }

  let state: OutlineControllerState = buildState();

  function commitState(notify: boolean): void {
    state = buildState();
    stateVersion += 1;
    if (!notify) {
      return;
    }
    const publishedVersion = stateVersion;
    for (const lease of [...leases]) {
      if (stateVersion !== publishedVersion) {
        return;
      }
      if (!lease.active) {
        continue;
      }
      try {
        lease.listener();
      } catch {
        // View listeners must not disrupt controller state consistency.
      }
    }
  }

  function pruneAndReconcile(
    nextSnapshot: OutlineSnapshot,
    nextEditable: boolean,
  ): boolean {
    let changed = nextSnapshot !== snapshot || nextEditable !== editable;
    const selectionActiveChanged =
      nextSnapshot.activeKey !== lastSelectionActiveKey;
    lastSelectionActiveKey = nextSnapshot.activeKey;

    snapshot = nextSnapshot;
    editable = nextEditable;

    const validKeys = new Set(snapshot.entries.map((entry) => entry.key));

    // Prune collapsed keys that no longer exist.
    for (const key of [...collapsedKeys]) {
      if (!validKeys.has(key)) {
        collapsedKeys.delete(key);
        changed = true;
      }
    }

    // In hybrid mode, an explicit selection section change overrides stale viewport tracking.
    if (
      selectionActiveChanged &&
      view.activeTrackingMode === "hybrid" &&
      viewportActiveKey !== null
    ) {
      viewportActiveKey = null;
      changed = true;
    } else if (
      viewportActiveKey !== null &&
      !validKeys.has(viewportActiveKey)
    ) {
      viewportActiveKey = null;
      changed = true;
    }

    // Invalidate rename session if target disappeared, became readonly, or changed externally.
    if (renameSession !== null) {
      const targetEntry = snapshot.entries.find(
        (entry) => entry.key === renameSession!.key,
      );
      if (
        !editable ||
        targetEntry === undefined ||
        !targetEntry.capabilities.rename ||
        targetEntry.text !== renameSession.originalText
      ) {
        renameSession = null;
        changed = true;
      }
    }

    // Auto-expand active ancestor chain when enabled.
    if (view.autoExpandActive) {
      const effectiveActive = resolveEffectiveActiveKey(
        snapshot,
        viewportActiveKey,
        view.activeTrackingMode,
      );
      if (effectiveActive !== null) {
        const activeEntry = snapshot.entries.find(
          (entry) => entry.key === effectiveActive,
        );
        if (activeEntry !== undefined) {
          for (const ancestorKey of activeEntry.ancestorKeys) {
            if (collapsedKeys.delete(ancestorKey)) {
              changed = true;
            }
          }
        }
      }
    }

    if (focusedKey !== null && !validKeys.has(focusedKey)) {
      focusedKey = null;
      changed = true;
    }

    return changed;
  }

  function syncFromEditor(notify: boolean): void {
    if (disposed) {
      return;
    }
    const nextSnapshot = output.getSnapshot();
    const nextEditable = editor.isEditable();
    if (pruneAndReconcile(nextSnapshot, nextEditable)) {
      commitState(notify);
    }
  }

  function disposedResult(key?: string): OutlineActionResult {
    return Object.freeze({
      status: "disposed",
      ...(key === undefined ? {} : { key }),
      reason: "Outline controller has been disposed.",
    });
  }

  const controller: OutlineController = {
    editor,
    getState() {
      return state;
    },
    subscribe(listener: () => void) {
      if (disposed) {
        return () => {};
      }
      const lease: ListenerLease = { listener, active: true };
      leases.add(lease);
      return () => {
        if (!lease.active) {
          return;
        }
        lease.active = false;
        leases.delete(lease);
      };
    },
    mount() {
      if (disposed) {
        throw new Error(
          "@soeditor/outline controller has already been disposed",
        );
      }
      if (mounted) {
        throw new Error("@soeditor/outline controller is already mounted");
      }
      const token = ++mountToken;
      const cleanups: Array<() => void> = [];
      try {
        cleanups.push(
          output.subscribe(() => {
            if (token !== mountToken || disposed) {
              return;
            }
            syncFromEditor(true);
          }),
        );
        cleanups.push(
          editor.registerEditableListener(() => {
            if (token !== mountToken || disposed) {
              return;
            }
            syncFromEditor(true);
          }),
        );
      } catch (error) {
        for (const cleanup of cleanups.reverse()) {
          try {
            cleanup();
          } catch {
            // Preserve primary mount failure.
          }
        }
        throw error;
      }

      mounted = true;
      pruneAndReconcile(output.getSnapshot(), editor.isEditable());
      commitState(true);

      let active = true;
      const unmount = (): void => {
        if (!active || token !== mountToken) {
          return;
        }
        active = false;
        mounted = false;
        activeUnmount = null;
        const errors: unknown[] = [];
        for (const cleanup of cleanups.reverse()) {
          try {
            cleanup();
          } catch (cleanupError) {
            errors.push(cleanupError);
          }
        }
        if (!disposed) {
          commitState(true);
        }
        if (errors.length > 0) {
          throw new AggregateError(
            errors,
            "@soeditor/outline controller unmount failed",
          );
        }
      };

      activeUnmount = unmount;
      return unmount;
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      renameSession = null;
      const unmount = activeUnmount;
      activeUnmount = null;
      let unmountError: unknown = undefined;
      if (unmount !== null) {
        try {
          unmount();
        } catch (error) {
          unmountError = error;
        }
      }
      mounted = false;
      commitState(true);
      for (const lease of leases) {
        lease.active = false;
      }
      leases.clear();
      if (unmountError !== undefined) {
        throw unmountError;
      }
    },
    setViewOptions(patch: OutlineViewOptionsPatch) {
      if (disposed) {
        return;
      }
      const nextView = normalizeViewOptions(patch, view);
      if (viewOptionsEqual(view, nextView)) {
        return;
      }
      view = nextView;
      if (view.autoExpandActive) {
        pruneAndReconcile(snapshot, editable);
      }
      commitState(true);
    },
    setFilterQuery(query: string) {
      if (disposed) {
        return;
      }
      if (query === view.filterQuery) {
        return;
      }
      view = normalizeViewOptions({ filterQuery: query }, view);
      commitState(true);
    },
    clearFilter() {
      if (disposed) {
        return;
      }
      if (view.filterQuery === "" && view.maxLevel === 6) {
        return;
      }
      view = normalizeViewOptions({ filterQuery: "", maxLevel: 6 }, view);
      commitState(true);
    },
    setMaxLevel(level: OutlineHeadingLevel) {
      if (disposed) {
        return;
      }
      const nextView = normalizeViewOptions({ maxLevel: level }, view);
      if (viewOptionsEqual(view, nextView)) {
        return;
      }
      view = nextView;
      commitState(true);
    },
    setViewportActiveKey(key: string | null) {
      if (disposed) {
        return;
      }
      const normalized =
        key !== null && snapshot.entries.some((entry) => entry.key === key)
          ? key
          : null;
      if (normalized === viewportActiveKey) {
        return;
      }
      viewportActiveKey = normalized;
      if (view.autoExpandActive && normalized !== null) {
        const entry = snapshot.entries.find(
          (candidate) => candidate.key === normalized,
        );
        if (entry !== undefined) {
          for (const ancestorKey of entry.ancestorKeys) {
            collapsedKeys.delete(ancestorKey);
          }
        }
      }
      commitState(true);
    },
    toggleCollapsed(key: string) {
      if (disposed) {
        return false;
      }
      const entry = snapshot.entries.find((candidate) => candidate.key === key);
      if (entry === undefined || entry.childKeys.length === 0) {
        return false;
      }
      if (collapsedKeys.has(key)) {
        collapsedKeys.delete(key);
      } else {
        collapsedKeys.add(key);
      }
      commitState(true);
      return true;
    },
    setCollapsed(key: string, collapsed: boolean) {
      if (disposed) {
        return false;
      }
      const entry = snapshot.entries.find((candidate) => candidate.key === key);
      if (entry === undefined || entry.childKeys.length === 0) {
        return false;
      }
      const already = collapsedKeys.has(key);
      if (already === collapsed) {
        return false;
      }
      if (collapsed) {
        collapsedKeys.add(key);
      } else {
        collapsedKeys.delete(key);
      }
      commitState(true);
      return true;
    },
    expandAll() {
      if (disposed || collapsedKeys.size === 0) {
        return;
      }
      collapsedKeys = new Set<string>();
      commitState(true);
    },
    collapseAll() {
      if (disposed) {
        return;
      }
      const next = new Set<string>();
      for (const entry of snapshot.entries) {
        if (entry.childKeys.length > 0) {
          next.add(entry.key);
        }
      }
      if (
        next.size === collapsedKeys.size &&
        [...next].every((key) => collapsedKeys.has(key))
      ) {
        return;
      }
      collapsedKeys = next;
      commitState(true);
    },
    expandToKey(key: string) {
      if (disposed) {
        return false;
      }
      const entry = snapshot.entries.find((candidate) => candidate.key === key);
      if (entry === undefined) {
        return false;
      }
      let changed = false;
      for (const ancestorKey of entry.ancestorKeys) {
        if (collapsedKeys.delete(ancestorKey)) {
          changed = true;
        }
      }
      if (changed) {
        commitState(true);
      }
      return changed;
    },
    focusKey(key: string | null) {
      if (disposed) {
        return;
      }
      const nextKey =
        key !== null && state.viewModel.rows.some((row) => row.key === key)
          ? key
          : null;
      if (nextKey === state.focusedKey) {
        return;
      }
      focusedKey = nextKey;
      commitState(true);
    },
    focusNext() {
      if (disposed) {
        return null;
      }
      const rows = state.viewModel.rows;
      if (rows.length === 0) {
        return null;
      }
      const currentIndex = rows.findIndex(
        (row) => row.key === state.viewModel.focusedKey,
      );
      const nextRow =
        currentIndex === -1
          ? rows[0]!
          : rows[Math.min(currentIndex + 1, rows.length - 1)]!;
      if (nextRow.key !== state.focusedKey) {
        focusedKey = nextRow.key;
        commitState(true);
      }
      return nextRow.key;
    },
    focusPrevious() {
      if (disposed) {
        return null;
      }
      const rows = state.viewModel.rows;
      if (rows.length === 0) {
        return null;
      }
      const currentIndex = rows.findIndex(
        (row) => row.key === state.viewModel.focusedKey,
      );
      const prevRow =
        currentIndex === -1
          ? rows[rows.length - 1]!
          : rows[Math.max(currentIndex - 1, 0)]!;
      if (prevRow.key !== state.focusedKey) {
        focusedKey = prevRow.key;
        commitState(true);
      }
      return prevRow.key;
    },
    focusParent() {
      if (disposed) {
        return null;
      }
      const current = state.viewModel.rows.find(
        (row) => row.key === state.viewModel.focusedKey,
      );
      if (current === undefined || current.parentKey === null) {
        return null;
      }
      if (state.viewModel.rows.some((row) => row.key === current.parentKey)) {
        focusedKey = current.parentKey;
        commitState(true);
        return current.parentKey;
      }
      return null;
    },
    focusFirstChild() {
      if (disposed) {
        return null;
      }
      const rows = state.viewModel.rows;
      const currentIndex = rows.findIndex(
        (row) => row.key === state.viewModel.focusedKey,
      );
      if (currentIndex === -1) {
        return null;
      }
      const current = rows[currentIndex]!;
      const candidate = rows[currentIndex + 1];
      if (candidate !== undefined && candidate.parentKey === current.key) {
        focusedKey = candidate.key;
        commitState(true);
        return candidate.key;
      }
      return null;
    },
    focusFirst() {
      if (disposed) {
        return null;
      }
      const first = state.viewModel.rows[0];
      if (first === undefined) {
        return null;
      }
      if (first.key !== state.focusedKey) {
        focusedKey = first.key;
        commitState(true);
      }
      return first.key;
    },
    focusLast() {
      if (disposed) {
        return null;
      }
      const last = state.viewModel.rows[state.viewModel.rows.length - 1];
      if (last === undefined) {
        return null;
      }
      if (last.key !== state.focusedKey) {
        focusedKey = last.key;
        commitState(true);
      }
      return last.key;
    },
    handleTreeNavigationKey(key) {
      if (disposed || renameSession !== null) return undefined;
      switch (key) {
        case "ArrowDown":
          return controller.focusNext();
        case "ArrowUp":
          return controller.focusPrevious();
        case "Home":
          return controller.focusFirst();
        case "End":
          return controller.focusLast();
        case "ArrowRight":
        case "ArrowLeft": {
          const row = state.viewModel.rows.find(
            (candidate) => candidate.focused,
          );
          if (row === undefined) return undefined;
          const expand = key === "ArrowRight";
          if (
            row.hasChildren &&
            !state.viewModel.hasQuery &&
            row.expanded !== expand
          ) {
            controller.setCollapsed(row.key, !expand);
            return null;
          }
          return expand
            ? controller.focusFirstChild()
            : controller.focusParent();
        }
        default:
          return undefined;
      }
    },
    navigateTo(key: string, options?: OutlineNavigationOptions) {
      if (disposed) {
        return disposedResult(key);
      }
      const entry = output
        .getSnapshot()
        .entries.find((candidate) => candidate.key === key);
      if (entry === undefined) {
        return Object.freeze({
          status: "not-found",
          key,
          reason: "Heading entry was not found.",
        });
      }
      if (!entry.capabilities.navigate) {
        return Object.freeze({
          status: "unsupported",
          key,
          reason: "This outline entry does not support navigation.",
        });
      }
      const result = output.navigateTo(key, options);
      if (result.status === "navigated") {
        focusedKey = key;
        if (view.activeTrackingMode === "hybrid") {
          viewportActiveKey = null;
        }
        syncFromEditor(false);
        commitState(true);
        onNavigate?.({
          key,
          entry,
          ...(options === undefined ? {} : { options }),
        });
      }
      return result;
    },
    beginRename(key: string) {
      if (disposed) {
        return disposedResult(key);
      }
      if (!editor.isEditable()) {
        return Object.freeze({
          status: "readonly",
          key,
          reason: "Cannot rename heading while editor is read-only.",
        });
      }
      const entry = output
        .getSnapshot()
        .entries.find((candidate) => candidate.key === key);
      if (entry === undefined) {
        return Object.freeze({
          status: "not-found",
          key,
          reason: "Heading entry was not found.",
        });
      }
      if (!entry.capabilities.rename) {
        return Object.freeze({
          status: "unsupported",
          key,
          reason: "This outline entry does not support renaming.",
        });
      }
      renameSession = Object.freeze({
        sessionId: ++renameSessionSeq,
        key,
        originalText: entry.text,
        draftText: entry.text,
        revision: output.getSnapshot().revision,
      });
      focusedKey = key;
      commitState(true);
      return Object.freeze({
        status: "committed",
        key,
        text: entry.text,
      });
    },
    updateRenameDraft(text: string) {
      if (disposed) {
        return disposedResult();
      }
      if (renameSession === null) {
        return Object.freeze({
          status: "stale",
          reason: "No active rename session.",
        });
      }
      if (renameSession.draftText === text) {
        return Object.freeze({
          status: "noop",
          key: renameSession.key,
          text,
        });
      }
      renameSession = Object.freeze({
        ...renameSession,
        draftText: text,
      });
      commitState(true);
      return Object.freeze({
        status: "committed",
        key: renameSession.key,
        text,
      });
    },
    commitRename(options) {
      if (disposed) {
        return disposedResult();
      }
      if (renameSession === null) {
        return Object.freeze({
          status: "stale",
          reason: "No active rename session.",
        });
      }
      const activeSession = renameSession;
      renameSession = null;
      const result = output.renameHeading(
        activeSession.key,
        activeSession.draftText,
        {
          expectedText: activeSession.originalText,
          ...(options?.preserveDOMFocus === undefined
            ? {}
            : { preserveDOMFocus: options.preserveDOMFocus }),
        },
      );
      syncFromEditor(false);
      commitState(true);
      return result;
    },
    cancelRename(reason?: string) {
      if (disposed) {
        return disposedResult();
      }
      if (renameSession === null) {
        return Object.freeze({
          status: "noop",
          reason: "No active rename session to cancel.",
        });
      }
      const cancelledKey = renameSession.key;
      renameSession = null;
      commitState(true);
      return Object.freeze({
        status: "cancelled",
        key: cancelledKey,
        ...(reason === undefined ? {} : { reason }),
      });
    },
    renameHeading(key: string, text: string, options) {
      if (disposed) {
        return disposedResult(key);
      }
      const result = output.renameHeading(key, text, options);
      syncFromEditor(true);
      return result;
    },
    setHeadingLevel(
      key: string,
      level: OutlineHeadingLevel,
      options?: OutlineSetLevelOptions,
    ) {
      if (disposed) {
        return disposedResult(key);
      }
      const result = output.setHeadingLevel(key, level, options);
      if (result.status === "committed" && result.key !== undefined) {
        focusedKey = result.key;
      }
      syncFromEditor(true);
      return result;
    },
    promoteHeading(key: string, options?: OutlineLevelStepOptions) {
      if (disposed) {
        return disposedResult(key);
      }
      const result = output.promoteHeading(key, options);
      if (result.status === "committed" && result.key !== undefined) {
        focusedKey = result.key;
      }
      syncFromEditor(true);
      return result;
    },
    demoteHeading(key: string, options?: OutlineLevelStepOptions) {
      if (disposed) {
        return disposedResult(key);
      }
      const result = output.demoteHeading(key, options);
      if (result.status === "committed" && result.key !== undefined) {
        focusedKey = result.key;
      }
      syncFromEditor(true);
      return result;
    },
    removeHeading(key: string, options?: OutlineRemoveOptions) {
      if (disposed) {
        return disposedResult(key);
      }
      if (renameSession?.key === key) {
        renameSession = null;
      }
      const result = output.removeHeading(key, options);
      syncFromEditor(true);
      return result;
    },
    moveSection(
      sourceKey: string,
      targetKey: string,
      position: OutlineMovePosition,
      options?: OutlineMoveOptions,
    ) {
      if (disposed) {
        return disposedResult(sourceKey);
      }
      const result = output.moveSection(
        sourceKey,
        targetKey,
        position,
        options,
      );
      if (result.status === "committed") {
        focusedKey = sourceKey;
      }
      syncFromEditor(true);
      return result;
    },
    moveSectionByStep(
      sourceKey: string,
      direction: OutlineMoveDirection,
      options?: OutlineMoveOptions,
    ) {
      if (disposed) {
        return disposedResult(sourceKey);
      }
      const result = output.moveSectionByStep(sourceKey, direction, options);
      if (result.status === "committed") {
        focusedKey = sourceKey;
      }
      syncFromEditor(true);
      return result;
    },
    copyHeadingLink(key: string) {
      if (disposed) {
        return disposedResult(key);
      }
      const entry = output
        .getSnapshot()
        .entries.find((candidate) => candidate.key === key);
      if (entry === undefined) {
        return Object.freeze({
          status: "not-found",
          key,
          reason: "Heading entry was not found.",
        });
      }
      if (!entry.capabilities.copyLink) {
        return Object.freeze({
          status: "unsupported",
          key,
          reason: "This outline entry does not support link copying.",
        });
      }
      if (onCopyHeadingLink === undefined) {
        return Object.freeze({
          status: "unsupported",
          key,
          reason: "Host did not configure onCopyHeadingLink.",
        });
      }
      const handled = onCopyHeadingLink({
        key: entry.key,
        slug: entry.slug,
        entry,
      });
      if (handled === false) {
        return Object.freeze({
          status: "cancelled",
          key,
          reason: "Host cancelled copying heading link.",
        });
      }
      return Object.freeze({
        status: "committed",
        key,
        text: `#${entry.slug}`,
      });
    },
  };
  return controller;
}
