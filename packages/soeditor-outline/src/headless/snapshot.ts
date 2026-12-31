import {
  $getRoot,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  type EditorState,
  type LexicalEditor,
  type LexicalNode,
} from "lexical";

import { $isOutlineFlowContainer } from "../model/section.js";

import {
  BUILT_IN_HEADING_SOURCE_ID,
  DEFAULT_HEADING_CAPABILITIES,
  DEFAULT_OUTLINE_CONFIG,
  READONLY_SOURCE_CAPABILITIES,
  isOutlineHeadingLevel,
  normalizeOutlineEntryCapabilities,
  sortOutlineSourcesInPlace,
  validateOutlineSource,
} from "../model/sources.js";
import {
  EMPTY_LEVEL_COUNTS,
  buildOutlineModel,
  resolveOutlineActivePath,
  type RawOutlineEntry,
} from "../model/tree.js";
import type {
  OutlineEntryCapabilities,
  OutlineSnapshot,
  OutlineSource,
  ResolvedOutlineConfig,
} from "../model/types.js";

interface ReadOutlineStateResult {
  readonly activeKey: string | null;
  readonly rawEntries: readonly RawOutlineEntry[];
  readonly truncated: boolean;
}

interface ListenerLease {
  readonly listener: () => void;
  active: boolean;
}

export const EMPTY_OUTLINE_SNAPSHOT: OutlineSnapshot = Object.freeze({
  revision: 0,
  activeKey: null,
  activePath: Object.freeze([]),
  entries: Object.freeze([]),
  items: Object.freeze([]),
  totalCount: 0,
  levelCounts: EMPTY_LEVEL_COUNTS,
  diagnostics: Object.freeze([]),
  truncated: false,
});

/**
 * Pure read helper that derives an `OutlineSnapshot` from an `EditorState`
 * using the provided config and outline sources (iterative DFS, no recursion).
 */
export function readOutlineSnapshotFromState(
  editorState: EditorState,
  sources: readonly OutlineSource[],
  config: ResolvedOutlineConfig = DEFAULT_OUTLINE_CONFIG,
  revision = 0,
): OutlineSnapshot {
  const state = readRawOutlineState(editorState, sources, config);
  const built = buildOutlineModel(state.rawEntries, state.truncated);
  return Object.freeze({
    revision,
    activeKey: state.activeKey,
    activePath: resolveOutlineActivePath(built.entries, state.activeKey),
    entries: built.entries,
    items: built.items,
    totalCount: built.entries.length,
    levelCounts: built.levelCounts,
    diagnostics: built.diagnostics,
    truncated: state.truncated,
  });
}

function matchSources(
  node: LexicalNode,
  sources: readonly OutlineSource[],
  isTopLevel: boolean,
): Readonly<{
  readonly sourceId: string;
  readonly kind: string;
  readonly text: string;
  readonly slugHint?: string;
  readonly level: 1 | 2 | 3 | 4 | 5 | 6;
  readonly capabilities: OutlineEntryCapabilities;
}> | null {
  for (const source of sources) {
    const matched = source.match(node);
    if (matched === null) {
      continue;
    }
    if (!isOutlineHeadingLevel(matched.level)) {
      throw new RangeError(
        `@soeditor/outline source "${source.id}" returned invalid heading level: ${String(matched.level)}`,
      );
    }
    const defaults =
      source.id === BUILT_IN_HEADING_SOURCE_ID
        ? DEFAULT_HEADING_CAPABILITIES
        : READONLY_SOURCE_CAPABILITIES;
    return {
      sourceId: source.id,
      kind: matched.kind,
      text: matched.text.trim(),
      ...(matched.slugHint === undefined ? {} : { slugHint: matched.slugHint }),
      level: matched.level,
      capabilities: normalizeOutlineEntryCapabilities(
        matched.capabilities,
        defaults,
        isTopLevel,
      ),
    };
  }
  return null;
}

function readRawOutlineState(
  editorState: EditorState,
  sources: readonly OutlineSource[],
  config: ResolvedOutlineConfig,
): ReadOutlineStateResult {
  return editorState.read(() => {
    const rawEntries: RawOutlineEntry[] = [];
    const selection = $getSelection();
    const selectedNode = $isRangeSelection(selection)
      ? selection.anchor.getNode()
      : (selection?.getNodes()[0] ?? null);
    const selectedTopLevelKey =
      selectedNode === null
        ? null
        : (selectedNode.getTopLevelElement()?.getKey() ?? null);

    let lastHeadingKey: string | null = null;
    let activeKey: string | null = null;
    let selectionFound = false;
    let truncated = false;

    const rootChildren = $getRoot().getChildren();
    const stack: Array<{
      readonly node: LexicalNode;
      readonly flowBlockKey: string;
      readonly isFlowBlock: boolean;
    }> = [];

    for (let index = rootChildren.length - 1; index >= 0; index -= 1) {
      const child = rootChildren[index]!;
      stack.push({
        node: child,
        flowBlockKey: child.getKey(),
        isFlowBlock: true,
      });
    }

    while (stack.length > 0) {
      const frame = stack.pop()!;
      const { node, flowBlockKey, isFlowBlock } = frame;
      const key = node.getKey();

      // Direct shadow-root containers (e.g. PageSectionNode) own top-level flow blocks.
      if ($isOutlineFlowContainer(node)) {
        const children = node.getChildren();
        for (let index = children.length - 1; index >= 0; index -= 1) {
          const child = children[index]!;
          stack.push({
            node: child,
            flowBlockKey: child.getKey(),
            isFlowBlock: true,
          });
        }
        if (!selectionFound && selectedNode === node) {
          selectionFound = true;
          activeKey = lastHeadingKey;
        }
        continue;
      }

      const allowEntry = config.includeNestedHeadings || isFlowBlock;
      if (allowEntry) {
        const matched = matchSources(node, sources, isFlowBlock);
        if (
          matched !== null &&
          matched.level >= config.minLevel &&
          matched.level <= config.maxLevel &&
          (config.includeEmptyHeadings || matched.text.length > 0)
        ) {
          if (rawEntries.length >= config.maxEntries) {
            truncated = true;
            if (selectionFound) {
              break;
            }
          } else {
            lastHeadingKey = key;
            rawEntries.push(
              Object.freeze({
                key,
                sourceId: matched.sourceId,
                kind: matched.kind,
                text: matched.text,
                ...(matched.slugHint === undefined
                  ? {}
                  : { slugHint: matched.slugHint }),
                level: matched.level,
                topLevelKey: flowBlockKey,
                isTopLevel: isFlowBlock,
                capabilities: matched.capabilities,
              }),
            );
          }
        }
      }

      if (!selectionFound && selectedNode === node) {
        selectionFound = true;
        activeKey = lastHeadingKey;
      }

      if ($isElementNode(node)) {
        const shouldDescend =
          config.includeNestedHeadings ||
          (!selectionFound && selectedTopLevelKey === flowBlockKey);
        if (shouldDescend) {
          const children = node.getChildren();
          for (let index = children.length - 1; index >= 0; index -= 1) {
            stack.push({
              node: children[index]!,
              flowBlockKey,
              isFlowBlock: false,
            });
          }
        }
      }
    }

    return Object.freeze({
      activeKey,
      rawEntries: Object.freeze(rawEntries),
      truncated,
    });
  });
}

function capabilitiesEqual(
  left: OutlineEntryCapabilities,
  right: OutlineEntryCapabilities,
): boolean {
  return (
    left.navigate === right.navigate &&
    left.rename === right.rename &&
    left.setLevel === right.setLevel &&
    left.remove === right.remove &&
    left.moveSection === right.moveSection &&
    left.copyLink === right.copyLink
  );
}

function rawEntriesEqual(
  left: readonly RawOutlineEntry[],
  right: readonly RawOutlineEntry[],
): boolean {
  if (left.length !== right.length) {
    return false;
  }
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index]!;
    const b = right[index]!;
    if (
      a.key !== b.key ||
      a.sourceId !== b.sourceId ||
      a.kind !== b.kind ||
      a.text !== b.text ||
      a.slugHint !== b.slugHint ||
      a.level !== b.level ||
      a.topLevelKey !== b.topLevelKey ||
      a.isTopLevel !== b.isTopLevel ||
      !capabilitiesEqual(a.capabilities, b.capabilities)
    ) {
      return false;
    }
  }
  return true;
}

export interface OutlineRuntimeStore {
  getEditor(): LexicalEditor | null;
  isDisposed(): boolean;
  getConfig(): ResolvedOutlineConfig;
  getSources(): readonly OutlineSource[];
  getSnapshot(): OutlineSnapshot;
  subscribe(listener: () => void): () => void;
  registerSource(source: OutlineSource): () => void;
  attach(editor: LexicalEditor): () => void;
}

export function createOutlineRuntimeStore(
  config: ResolvedOutlineConfig,
  initialSources: readonly OutlineSource[],
): OutlineRuntimeStore {
  const dynamicSources: OutlineSource[] = [...initialSources];
  sortOutlineSourcesInPlace(dynamicSources);

  let rawEntries: readonly RawOutlineEntry[] = Object.freeze([]);
  let truncated = false;
  let activeKey: string | null = null;
  let snapshot: OutlineSnapshot = EMPTY_OUTLINE_SNAPSHOT;
  let attached = false;
  let disposed = false;
  let attachedEditor: LexicalEditor | null = null;
  const leases = new Set<ListenerLease>();

  function notifyListeners(publishedRevision: number): void {
    for (const lease of [...leases]) {
      if (snapshot.revision !== publishedRevision) {
        return;
      }
      if (!lease.active) {
        continue;
      }
      try {
        lease.listener();
      } catch {
        // Read-only observers must not break editor updates.
      }
    }
  }

  function syncFromEditorState(
    editorState: EditorState,
    notify: boolean,
  ): void {
    const next = readRawOutlineState(editorState, dynamicSources, config);
    const entriesChanged =
      truncated !== next.truncated ||
      !rawEntriesEqual(rawEntries, next.rawEntries);
    if (!entriesChanged && activeKey === next.activeKey) {
      return;
    }

    const nextRevision = notify ? snapshot.revision + 1 : 0;
    activeKey = next.activeKey;

    if (entriesChanged) {
      rawEntries = next.rawEntries;
      truncated = next.truncated;
      const built = buildOutlineModel(rawEntries, truncated);
      snapshot = Object.freeze({
        revision: nextRevision,
        activeKey,
        activePath: resolveOutlineActivePath(built.entries, activeKey),
        entries: built.entries,
        items: built.items,
        totalCount: built.entries.length,
        levelCounts: built.levelCounts,
        diagnostics: built.diagnostics,
        truncated,
      });
    } else {
      snapshot = Object.freeze({
        revision: nextRevision,
        activeKey,
        activePath: resolveOutlineActivePath(snapshot.entries, activeKey),
        entries: snapshot.entries,
        items: snapshot.items,
        totalCount: snapshot.totalCount,
        levelCounts: snapshot.levelCounts,
        diagnostics: snapshot.diagnostics,
        truncated: snapshot.truncated,
      });
    }

    if (notify) {
      notifyListeners(snapshot.revision);
    }
  }

  return {
    getEditor() {
      return attachedEditor;
    },
    isDisposed() {
      return disposed;
    },
    getConfig() {
      return config;
    },
    getSources() {
      return dynamicSources;
    },
    getSnapshot() {
      return snapshot;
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
    registerSource(source: OutlineSource) {
      const validated = validateOutlineSource(source);
      if (disposed) {
        return () => {};
      }
      if (dynamicSources.some((existing) => existing.id === validated.id)) {
        throw new Error(
          `@soeditor/outline duplicate source id: "${validated.id}"`,
        );
      }
      dynamicSources.push(validated);
      sortOutlineSourcesInPlace(dynamicSources);
      if (attachedEditor !== null) {
        syncFromEditorState(attachedEditor.getEditorState(), true);
      }
      let active = true;
      return () => {
        if (!active) {
          return;
        }
        active = false;
        const index = dynamicSources.indexOf(validated);
        if (index !== -1) {
          dynamicSources.splice(index, 1);
          if (!disposed && attachedEditor !== null) {
            syncFromEditorState(attachedEditor.getEditorState(), true);
          }
        }
      };
    },
    attach(editor: LexicalEditor) {
      if (disposed) {
        throw new Error("@soeditor/outline store has already been disposed");
      }
      if (attached) {
        throw new Error("@soeditor/outline store is already attached");
      }
      attached = true;
      attachedEditor = editor;
      syncFromEditorState(editor.getEditorState(), false);
      const unregister = editor.registerUpdateListener(({ editorState }) => {
        syncFromEditorState(editorState, true);
      });
      let active = true;
      return () => {
        if (!active) {
          return;
        }
        active = false;
        attached = false;
        disposed = true;
        attachedEditor = null;
        try {
          unregister();
        } finally {
          for (const lease of leases) {
            lease.active = false;
          }
          leases.clear();
        }
      };
    },
  };
}
