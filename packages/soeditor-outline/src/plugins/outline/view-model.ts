import { findAdjacentSiblingSectionTarget } from "../../model/section.js";
import {
  filterOutlineEntries,
  resolveVisibleActiveKey,
} from "../../model/tree.js";
import type {
  OutlineDiagnostic,
  OutlineEntry,
  OutlineHeadingLevel,
  OutlineSnapshot,
  OutlineTextMatchRange,
} from "../../model/types.js";

export type OutlineActiveTrackingMode = "selection" | "viewport" | "hybrid";

export interface OutlineLabels {
  readonly panelTitle: string;
  readonly treeLabel: string;
  readonly searchPlaceholder: string;
  readonly searchLabel: string;
  readonly clearSearch: string;
  readonly maxLevelLabel: string;
  readonly allLevels: string;
  readonly levelUpTo: (level: OutlineHeadingLevel) => string;
  readonly toggleNumbering: string;
  readonly expandAll: string;
  readonly collapseAll: string;
  readonly closePanel: string;
  readonly untitledHeading: string;
  readonly emptyTitle: string;
  readonly emptyHint: string;
  readonly noMatchesTitle: string;
  readonly noMatchesHint: string;
  readonly expandItem: string;
  readonly collapseItem: string;
  readonly moreActions: string;
  readonly renameHeading: string;
  readonly renameInputLabel: string;
  readonly promoteHeading: string;
  readonly demoteHeading: string;
  readonly promoteSubtree: string;
  readonly demoteSubtree: string;
  readonly moveSectionUp: string;
  readonly moveSectionDown: string;
  readonly removeFromOutline: string;
  readonly deleteSection: string;
  readonly copyHeadingLink: string;
  readonly readonlyNotice: string;
  readonly diagnosticsSummary: (count: number) => string;
  readonly emptyHeadingDiagnostic: string;
  readonly skippedLevelDiagnostic: (
    level: OutlineHeadingLevel,
    expectedMaxLevel: OutlineHeadingLevel,
  ) => string;
  readonly truncatedDiagnostic: string;
}

export const DEFAULT_OUTLINE_LABELS: OutlineLabels =
  Object.freeze<OutlineLabels>({
    panelTitle: "文档大纲",
    treeLabel: "标题目录",
    searchPlaceholder: "筛选标题…",
    searchLabel: "筛选标题",
    clearSearch: "清空筛选",
    maxLevelLabel: "显示级别",
    allLevels: "全部级别",
    levelUpTo: (level) => `仅 H1–H${level}`,
    toggleNumbering: "显示编号",
    expandAll: "全部展开",
    collapseAll: "全部折叠",
    closePanel: "关闭文档大纲",
    untitledHeading: "未命名标题",
    emptyTitle: "暂无标题",
    emptyHint: "使用标题样式后将自动生成大纲",
    noMatchesTitle: "未找到匹配标题",
    noMatchesHint: "请尝试其他关键词或放宽级别筛选",
    expandItem: "展开子标题",
    collapseItem: "折叠子标题",
    moreActions: "更多标题操作",
    renameHeading: "重命名标题",
    renameInputLabel: "编辑标题文本",
    promoteHeading: "提升标题级别",
    demoteHeading: "降低标题级别",
    promoteSubtree: "连带子节升级",
    demoteSubtree: "连带子节降级",
    moveSectionUp: "上移章节",
    moveSectionDown: "下移章节",
    removeFromOutline: "从大纲移除",
    deleteSection: "删除整节",
    copyHeadingLink: "复制标题链接",
    readonlyNotice: "只读模式：仅可导航与复制链接",
    diagnosticsSummary: (count) => `${count} 项结构提示`,
    emptyHeadingDiagnostic: "空标题",
    skippedLevelDiagnostic: (level, expectedMaxLevel) =>
      `层级跳跃：H${level} 缺少上级 H${expectedMaxLevel}`,
    truncatedDiagnostic: "标题数量达到上限，部分标题未显示",
  });

export interface OutlineViewOptions {
  readonly filterQuery: string;
  readonly maxLevel: OutlineHeadingLevel;
  readonly showNumbering: boolean;
  readonly showDiagnostics: boolean;
  readonly activeTrackingMode: OutlineActiveTrackingMode;
  readonly autoExpandActive: boolean;
  readonly labels: OutlineLabels;
}

export interface OutlineRenameSession {
  readonly sessionId: number;
  readonly key: string;
  readonly originalText: string;
  readonly draftText: string;
  readonly revision: number;
}

export interface OutlineRowViewModel {
  readonly key: string;
  readonly sourceId: string;
  readonly kind: string;
  readonly text: string;
  readonly displayText: string;
  readonly isEmpty: boolean;
  readonly level: OutlineHeadingLevel;
  readonly depth: number;
  readonly parentKey: string | null;
  readonly numberLabel: string;
  readonly slug: string;
  readonly isTopLevel: boolean;
  readonly hasChildren: boolean;
  readonly descendantCount: number;
  readonly expanded: boolean;
  readonly active: boolean;
  readonly activeDescendant: boolean;
  readonly focused: boolean;
  readonly renaming: boolean;
  readonly directMatch: boolean;
  readonly matchRanges: readonly OutlineTextMatchRange[];
  readonly diagnostics: readonly OutlineDiagnostic[];
  readonly canNavigate: boolean;
  readonly canRename: boolean;
  readonly canPromote: boolean;
  readonly canDemote: boolean;
  readonly canRemove: boolean;
  readonly canDeleteSection: boolean;
  readonly canMoveUp: boolean;
  readonly canMoveDown: boolean;
  readonly canCopyLink: boolean;
  readonly ariaLevel: number;
  readonly ariaPosInSet: number;
  readonly ariaSetSize: number;
}

export interface OutlineViewModel {
  readonly rows: readonly OutlineRowViewModel[];
  readonly totalCount: number;
  readonly visibleCount: number;
  readonly directMatchCount: number;
  readonly isFiltered: boolean;
  readonly hasQuery: boolean;
  readonly activeKey: string | null;
  readonly visibleActiveKey: string | null;
  readonly focusedKey: string | null;
  readonly hasCollapsibleItems: boolean;
  readonly allExpanded: boolean;
  readonly allCollapsed: boolean;
  readonly diagnostics: readonly OutlineDiagnostic[];
  readonly truncated: boolean;
}

export interface BuildOutlineViewModelInput {
  readonly snapshot: OutlineSnapshot;
  readonly editable: boolean;
  readonly view: OutlineViewOptions;
  readonly collapsedKeys: ReadonlySet<string>;
  readonly focusedKey: string | null;
  readonly viewportActiveKey: string | null;
  readonly renameSession: OutlineRenameSession | null;
}

export function resolveEffectiveActiveKey(
  snapshot: OutlineSnapshot,
  viewportActiveKey: string | null,
  mode: OutlineActiveTrackingMode,
): string | null {
  const validViewportKey =
    viewportActiveKey !== null &&
    snapshot.entries.some((entry) => entry.key === viewportActiveKey)
      ? viewportActiveKey
      : null;

  if (mode === "selection") {
    return snapshot.activeKey;
  }
  if (mode === "viewport") {
    return validViewportKey;
  }
  return validViewportKey ?? snapshot.activeKey;
}

function formatDiagnosticMessage(
  diagnostic: OutlineDiagnostic,
  labels: OutlineLabels,
): string {
  if (diagnostic.code === "EMPTY_HEADING") {
    return labels.emptyHeadingDiagnostic;
  }
  if (
    diagnostic.code === "SKIPPED_LEVEL" &&
    diagnostic.level !== undefined &&
    diagnostic.expectedMaxLevel !== undefined
  ) {
    return labels.skippedLevelDiagnostic(
      diagnostic.level,
      diagnostic.expectedMaxLevel,
    );
  }
  if (diagnostic.code === "TRUNCATED") {
    return labels.truncatedDiagnostic;
  }
  return diagnostic.message;
}

export function buildOutlineViewModel(
  input: BuildOutlineViewModelInput,
): OutlineViewModel {
  const {
    snapshot,
    editable,
    view,
    collapsedKeys,
    focusedKey,
    viewportActiveKey,
    renameSession,
  } = input;

  const trimmedQuery = view.filterQuery.trim();
  const hasQuery = trimmedQuery.length > 0;
  const isFiltered = hasQuery || view.maxLevel < 6;

  const filterResult = filterOutlineEntries(snapshot.entries, {
    query: trimmedQuery,
    maxLevel: view.maxLevel,
    untitledFallbackText: view.labels.untitledHeading,
  });

  const activeKey = resolveEffectiveActiveKey(
    snapshot,
    viewportActiveKey,
    view.activeTrackingMode,
  );
  const visibleActiveKey = hasQuery
    ? activeKey !== null && filterResult.visibleKeys.has(activeKey)
      ? activeKey
      : null
    : resolveVisibleActiveKey(snapshot.entries, activeKey, collapsedKeys);

  // Determine which entries have visible children under the current filter/maxLevel.
  const visibleChildCounts = new Map<string, number>();
  for (const entry of snapshot.entries) {
    if (!filterResult.visibleKeys.has(entry.key)) {
      continue;
    }
    if (
      entry.parentKey !== null &&
      filterResult.visibleKeys.has(entry.parentKey)
    ) {
      visibleChildCounts.set(
        entry.parentKey,
        (visibleChildCounts.get(entry.parentKey) ?? 0) + 1,
      );
    }
  }

  const diagnosticsByKey = new Map<string, OutlineDiagnostic[]>();
  const localizedDiagnostics: OutlineDiagnostic[] = [];
  if (view.showDiagnostics) {
    for (const diagnostic of snapshot.diagnostics) {
      const localized = Object.freeze({
        ...diagnostic,
        message: formatDiagnosticMessage(diagnostic, view.labels),
      });
      localizedDiagnostics.push(localized);
      if (diagnostic.key !== null) {
        const list = diagnosticsByKey.get(diagnostic.key);
        if (list === undefined) {
          diagnosticsByKey.set(diagnostic.key, [localized]);
        } else {
          list.push(localized);
        }
      }
    }
  }

  // Filter out rows hidden by a collapsed ancestor (unless search query is active).
  const visibleEntries: OutlineEntry[] = [];
  let collapsibleCount = 0;
  let collapsedCollapsibleCount = 0;

  for (const entry of snapshot.entries) {
    if (!filterResult.visibleKeys.has(entry.key)) {
      continue;
    }
    const hasVisibleChildren = (visibleChildCounts.get(entry.key) ?? 0) > 0;
    if (hasVisibleChildren) {
      collapsibleCount += 1;
      if (collapsedKeys.has(entry.key)) {
        collapsedCollapsibleCount += 1;
      }
    }
    if (!hasQuery) {
      let hiddenByCollapse = false;
      for (const ancestorKey of entry.ancestorKeys) {
        if (collapsedKeys.has(ancestorKey)) {
          hiddenByCollapse = true;
          break;
        }
      }
      if (hiddenByCollapse) {
        continue;
      }
    }
    visibleEntries.push(entry);
  }

  // Compute ARIA posinset / setsize among visible siblings with the same parentKey.
  const siblingTotals = new Map<string | null, number>();
  for (const entry of visibleEntries) {
    siblingTotals.set(
      entry.parentKey,
      (siblingTotals.get(entry.parentKey) ?? 0) + 1,
    );
  }
  const siblingCounters = new Map<string | null, number>();

  const resolvedFocusedKey =
    focusedKey !== null &&
    visibleEntries.some((entry) => entry.key === focusedKey)
      ? focusedKey
      : visibleActiveKey !== null &&
          visibleEntries.some((entry) => entry.key === visibleActiveKey)
        ? visibleActiveKey
        : (visibleEntries[0]?.key ?? null);

  const rows: OutlineRowViewModel[] = visibleEntries.map((entry) => {
    const posInSet = (siblingCounters.get(entry.parentKey) ?? 0) + 1;
    siblingCounters.set(entry.parentKey, posInSet);
    const setSize = siblingTotals.get(entry.parentKey) ?? 1;

    const hasChildren = (visibleChildCounts.get(entry.key) ?? 0) > 0;
    const expanded = hasQuery || !collapsedKeys.has(entry.key);
    const isExactActive = entry.key === activeKey;
    const isVisibleActive = entry.key === visibleActiveKey;
    const activeDescendant = isVisibleActive && !isExactActive;
    const canMoveUp =
      editable &&
      entry.capabilities.moveSection &&
      entry.isTopLevel &&
      findAdjacentSiblingSectionTarget(snapshot.entries, entry.key, "up") !==
        null;
    const canMoveDown =
      editable &&
      entry.capabilities.moveSection &&
      entry.isTopLevel &&
      findAdjacentSiblingSectionTarget(snapshot.entries, entry.key, "down") !==
        null;

    return Object.freeze({
      key: entry.key,
      sourceId: entry.sourceId,
      kind: entry.kind,
      text: entry.text,
      displayText:
        entry.text.length > 0 ? entry.text : view.labels.untitledHeading,
      isEmpty: entry.isEmpty,
      level: entry.level,
      depth: entry.depth,
      parentKey: entry.parentKey,
      numberLabel: entry.numberLabel,
      slug: entry.slug,
      isTopLevel: entry.isTopLevel,
      hasChildren,
      descendantCount: entry.descendantCount,
      expanded,
      active: isVisibleActive,
      activeDescendant,
      focused: entry.key === resolvedFocusedKey,
      renaming: renameSession?.key === entry.key,
      directMatch: filterResult.directMatchKeys.has(entry.key),
      matchRanges:
        filterResult.matchRangesByKey.get(entry.key) ?? Object.freeze([]),
      diagnostics: Object.freeze(diagnosticsByKey.get(entry.key) ?? []),
      canNavigate: entry.capabilities.navigate,
      canRename: editable && entry.capabilities.rename,
      canPromote: editable && entry.capabilities.setLevel && entry.level > 1,
      canDemote: editable && entry.capabilities.setLevel && entry.level < 6,
      canRemove: editable && entry.capabilities.remove,
      canDeleteSection:
        editable && entry.capabilities.remove && entry.isTopLevel,
      canMoveUp,
      canMoveDown,
      canCopyLink: entry.capabilities.copyLink,
      ariaLevel: entry.depth + 1,
      ariaPosInSet: posInSet,
      ariaSetSize: setSize,
    });
  });

  return Object.freeze({
    rows: Object.freeze(rows),
    totalCount: snapshot.totalCount,
    visibleCount: rows.length,
    directMatchCount: filterResult.directMatchKeys.size,
    isFiltered,
    hasQuery,
    activeKey,
    visibleActiveKey,
    focusedKey: resolvedFocusedKey,
    hasCollapsibleItems: collapsibleCount > 0,
    allExpanded: collapsibleCount === 0 || collapsedCollapsibleCount === 0,
    allCollapsed:
      collapsibleCount > 0 && collapsedCollapsibleCount === collapsibleCount,
    diagnostics: Object.freeze(localizedDiagnostics),
    truncated: snapshot.truncated,
  });
}
