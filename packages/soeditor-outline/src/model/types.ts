import type { LexicalNode } from "lexical";

export type OutlineHeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

export interface OutlineEntryCapabilities {
  readonly navigate: boolean;
  readonly rename: boolean;
  readonly setLevel: boolean;
  readonly remove: boolean;
  readonly moveSection: boolean;
  readonly copyLink: boolean;
}

export interface OutlineSourceMatch {
  readonly kind: string;
  readonly level: OutlineHeadingLevel;
  readonly text: string;
  readonly slugHint?: string;
  readonly capabilities?: Partial<OutlineEntryCapabilities>;
}

/**
 * Product-neutral contract for extracting outline entries from Lexical nodes.
 *
 * `match()` runs inside `EditorState.read()` and must be pure and side-effect free.
 */
export interface OutlineSource {
  readonly id: string;
  readonly priority?: number;
  match(node: LexicalNode): OutlineSourceMatch | null;
}

export interface OutlineEntry {
  readonly key: string;
  readonly sourceId: string;
  readonly kind: string;
  readonly text: string;
  readonly isEmpty: boolean;
  readonly level: OutlineHeadingLevel;
  readonly depth: number;
  readonly index: number;
  readonly parentKey: string | null;
  readonly ancestorKeys: readonly string[];
  readonly childKeys: readonly string[];
  readonly descendantCount: number;
  readonly numberLabel: string;
  readonly slug: string;
  readonly topLevelKey: string;
  readonly isTopLevel: boolean;
  readonly capabilities: OutlineEntryCapabilities;
}

export interface OutlineItem {
  readonly key: string;
  readonly sourceId: string;
  readonly kind: string;
  readonly text: string;
  readonly isEmpty: boolean;
  readonly level: OutlineHeadingLevel;
  readonly depth: number;
  readonly index: number;
  readonly parentKey: string | null;
  readonly numberLabel: string;
  readonly slug: string;
  readonly descendantCount: number;
  readonly isTopLevel: boolean;
  readonly capabilities: OutlineEntryCapabilities;
  readonly children: readonly OutlineItem[];
}

export type OutlineDiagnosticCode =
  "EMPTY_HEADING" | "SKIPPED_LEVEL" | "TRUNCATED";

export interface OutlineDiagnostic {
  readonly code: OutlineDiagnosticCode;
  readonly key: string | null;
  readonly level?: OutlineHeadingLevel;
  readonly expectedMaxLevel?: OutlineHeadingLevel;
  readonly message: string;
}

export type OutlineLevelCounts = Readonly<Record<OutlineHeadingLevel, number>>;

export interface OutlineSnapshot {
  readonly revision: number;
  readonly activeKey: string | null;
  readonly activePath: readonly string[];
  readonly entries: readonly OutlineEntry[];
  readonly items: readonly OutlineItem[];
  readonly totalCount: number;
  readonly levelCounts: OutlineLevelCounts;
  readonly diagnostics: readonly OutlineDiagnostic[];
  readonly truncated: boolean;
}

export type OutlineActionStatus =
  | "navigated"
  | "committed"
  | "noop"
  | "readonly"
  | "stale"
  | "invalid"
  | "unsupported"
  | "not-found"
  | "cancelled"
  | "disposed";

export interface OutlineActionResult {
  readonly status: OutlineActionStatus;
  readonly key?: string;
  readonly reason?: string;
  readonly affectedKeys?: readonly string[];
  readonly level?: OutlineHeadingLevel;
  readonly text?: string;
}

export type OutlineSelectionPlacement = "start" | "end" | "select";

export interface OutlineNavigationOptions {
  readonly placement?: OutlineSelectionPlacement;
  readonly preserveDOMFocus?: boolean;
}

export interface OutlineRenameOptions {
  readonly expectedText?: string;
  readonly preserveDOMFocus?: boolean;
}

export interface OutlineSetLevelOptions {
  readonly includeSubtree?: boolean;
  readonly expectedLevel?: OutlineHeadingLevel;
  readonly preserveDOMFocus?: boolean;
}

export interface OutlineLevelStepOptions {
  readonly includeSubtree?: boolean;
  readonly preserveDOMFocus?: boolean;
}

export type OutlineRemoveMode = "convert-to-paragraph" | "delete-section";

export interface OutlineRemoveOptions {
  readonly mode?: OutlineRemoveMode;
  readonly expectedText?: string;
  readonly preserveDOMFocus?: boolean;
}

export type OutlineMovePosition = "before" | "after";
export type OutlineMoveDirection = "up" | "down";

export interface OutlineMoveOptions {
  readonly preserveDOMFocus?: boolean;
}

export interface OutlineTextMatchRange {
  readonly start: number;
  readonly end: number;
}

export interface OutlineFilterResult {
  readonly query: string;
  readonly maxLevel: OutlineHeadingLevel;
  readonly visibleKeys: ReadonlySet<string>;
  readonly directMatchKeys: ReadonlySet<string>;
  readonly matchRangesByKey: ReadonlyMap<
    string,
    readonly OutlineTextMatchRange[]
  >;
}

export interface OutlineSectionRange {
  readonly headingKey: string;
  readonly level: OutlineHeadingLevel;
  readonly startIndex: number;
  readonly endIndex: number;
  readonly blockKeys: readonly string[];
}

export interface OutlineConfig {
  readonly maxEntries?: number;
  readonly includeEmptyHeadings?: boolean;
  readonly includeNestedHeadings?: boolean;
  readonly minLevel?: OutlineHeadingLevel;
  readonly maxLevel?: OutlineHeadingLevel;
  readonly sources?: readonly OutlineSource[];
  readonly includeBuiltInHeadingSource?: boolean;
}

export interface ResolvedOutlineConfig {
  readonly maxEntries: number;
  readonly includeEmptyHeadings: boolean;
  readonly includeNestedHeadings: boolean;
  readonly minLevel: OutlineHeadingLevel;
  readonly maxLevel: OutlineHeadingLevel;
  readonly includeBuiltInHeadingSource: boolean;
}

export interface OutlineOutput {
  getSnapshot(): OutlineSnapshot;
  getConfig(): ResolvedOutlineConfig;
  subscribe(listener: () => void): () => void;
  registerSource(source: OutlineSource): () => void;
  navigateTo(
    key: string,
    options?: OutlineNavigationOptions,
  ): OutlineActionResult;
  renameHeading(
    key: string,
    text: string,
    options?: OutlineRenameOptions,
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
}
