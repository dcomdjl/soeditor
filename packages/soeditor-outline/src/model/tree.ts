import type {
  OutlineDiagnostic,
  OutlineEntry,
  OutlineEntryCapabilities,
  OutlineFilterResult,
  OutlineHeadingLevel,
  OutlineItem,
  OutlineLevelCounts,
  OutlineTextMatchRange,
} from "./types.js";

export interface RawOutlineEntry {
  readonly key: string;
  readonly sourceId: string;
  readonly kind: string;
  readonly text: string;
  readonly slugHint?: string;
  readonly level: OutlineHeadingLevel;
  readonly topLevelKey: string;
  readonly isTopLevel: boolean;
  readonly capabilities: OutlineEntryCapabilities;
}

export interface BuiltOutlineModel {
  readonly entries: readonly OutlineEntry[];
  readonly items: readonly OutlineItem[];
  readonly levelCounts: OutlineLevelCounts;
  readonly diagnostics: readonly OutlineDiagnostic[];
}

interface MutableNodeRecord {
  readonly raw: RawOutlineEntry;
  readonly index: number;
  readonly depth: number;
  readonly parentKey: string | null;
  readonly ancestorKeys: readonly string[];
  readonly numberLabel: string;
  readonly slug: string;
  readonly children: MutableNodeRecord[];
  descendantCount: number;
}

export const EMPTY_LEVEL_COUNTS: OutlineLevelCounts = Object.freeze({
  1: 0,
  2: 0,
  3: 0,
  4: 0,
  5: 0,
  6: 0,
});

/**
 * Generates a URL-safe, Unicode-preserving slug base from heading text.
 */
export function createOutlineSlugBase(text: string): string {
  const normalized = text
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]+/gu, "")
    .replace(/[\s_]+/gu, "-")
    .replace(/-+/gu, "-")
    .replace(/^-|-$/gu, "");
  return normalized.length > 0 ? normalized : "section";
}

export function buildOutlineModel(
  rawEntries: readonly RawOutlineEntry[],
  truncated: boolean,
): BuiltOutlineModel {
  if (rawEntries.length === 0) {
    const diagnostics: readonly OutlineDiagnostic[] = truncated
      ? Object.freeze([
          Object.freeze({
            code: "TRUNCATED",
            key: null,
            message: "Outline reached the maximum entry limit.",
          }),
        ])
      : Object.freeze([]);
    return Object.freeze({
      entries: Object.freeze([]),
      items: Object.freeze([]),
      levelCounts: EMPTY_LEVEL_COUNTS,
      diagnostics,
    });
  }

  const levelCountsMutable: Record<OutlineHeadingLevel, number> = {
    1: 0,
    2: 0,
    3: 0,
    4: 0,
    5: 0,
    6: 0,
  };
  const diagnostics: OutlineDiagnostic[] = [];
  const slugCounts = new Map<string, number>();

  const roots: MutableNodeRecord[] = [];
  const stack: MutableNodeRecord[] = [];
  const allRecords: MutableNodeRecord[] = [];

  let previousLevel: OutlineHeadingLevel | null = null;

  for (let index = 0; index < rawEntries.length; index += 1) {
    const raw = rawEntries[index]!;
    levelCountsMutable[raw.level] += 1;

    const isEmpty = raw.text.length === 0;
    if (isEmpty) {
      diagnostics.push(
        Object.freeze({
          code: "EMPTY_HEADING",
          key: raw.key,
          level: raw.level,
          message: `Heading H${raw.level} is empty.`,
        }),
      );
    }

    if (previousLevel !== null && raw.level > previousLevel + 1) {
      const expectedMaxLevel = (previousLevel + 1) as OutlineHeadingLevel;
      diagnostics.push(
        Object.freeze({
          code: "SKIPPED_LEVEL",
          key: raw.key,
          level: raw.level,
          expectedMaxLevel,
          message: `Heading level jumped from H${previousLevel} to H${raw.level}.`,
        }),
      );
    }
    previousLevel = raw.level;

    while (
      stack.length > 0 &&
      stack[stack.length - 1]!.raw.level >= raw.level
    ) {
      stack.pop();
    }

    const parent = stack[stack.length - 1] ?? null;
    const depth = stack.length;
    const siblingNumber =
      (parent === null ? roots.length : parent.children.length) + 1;
    const numberLabel =
      parent === null
        ? String(siblingNumber)
        : `${parent.numberLabel}.${siblingNumber}`;
    const ancestorKeys = Object.freeze(stack.map((node) => node.raw.key));

    const slugBase = createOutlineSlugBase(raw.slugHint ?? raw.text);
    const seen = slugCounts.get(slugBase) ?? 0;
    slugCounts.set(slugBase, seen + 1);
    const slug = seen === 0 ? slugBase : `${slugBase}-${seen + 1}`;

    const record: MutableNodeRecord = {
      raw,
      index,
      depth,
      parentKey: parent?.raw.key ?? null,
      ancestorKeys,
      numberLabel,
      slug,
      children: [],
      descendantCount: 0,
    };

    if (parent === null) {
      roots.push(record);
    } else {
      parent.children.push(record);
    }
    for (const ancestor of stack) {
      ancestor.descendantCount += 1;
    }

    stack.push(record);
    allRecords.push(record);
  }

  if (truncated) {
    diagnostics.push(
      Object.freeze({
        code: "TRUNCATED",
        key: null,
        message: "Outline reached the maximum entry limit.",
      }),
    );
  }

  const entries = Object.freeze(
    allRecords.map((record): OutlineEntry =>
      Object.freeze({
        key: record.raw.key,
        sourceId: record.raw.sourceId,
        kind: record.raw.kind,
        text: record.raw.text,
        isEmpty: record.raw.text.length === 0,
        level: record.raw.level,
        depth: record.depth,
        index: record.index,
        parentKey: record.parentKey,
        ancestorKeys: record.ancestorKeys,
        childKeys: Object.freeze(record.children.map((child) => child.raw.key)),
        descendantCount: record.descendantCount,
        numberLabel: record.numberLabel,
        slug: record.slug,
        topLevelKey: record.raw.topLevelKey,
        isTopLevel: record.raw.isTopLevel,
        capabilities: record.raw.capabilities,
      }),
    ),
  );

  const items = Object.freeze(roots.map(freezeOutlineItem));

  return Object.freeze({
    entries,
    items,
    levelCounts: Object.freeze(levelCountsMutable),
    diagnostics: Object.freeze(diagnostics),
  });
}

function freezeOutlineItem(record: MutableNodeRecord): OutlineItem {
  return Object.freeze({
    key: record.raw.key,
    sourceId: record.raw.sourceId,
    kind: record.raw.kind,
    text: record.raw.text,
    isEmpty: record.raw.text.length === 0,
    level: record.raw.level,
    depth: record.depth,
    index: record.index,
    parentKey: record.parentKey,
    numberLabel: record.numberLabel,
    slug: record.slug,
    descendantCount: record.descendantCount,
    isTopLevel: record.raw.isTopLevel,
    capabilities: record.raw.capabilities,
    children: Object.freeze(record.children.map(freezeOutlineItem)),
  });
}

export function resolveOutlineActivePath(
  entries: readonly OutlineEntry[],
  activeKey: string | null,
): readonly string[] {
  if (activeKey === null) {
    return Object.freeze([]);
  }
  const entry = entries.find((candidate) => candidate.key === activeKey);
  if (entry === undefined) {
    return Object.freeze([]);
  }
  return Object.freeze([...entry.ancestorKeys, entry.key]);
}

/**
 * When `activeKey` is hidden inside a collapsed ancestor, maps it to the
 * outermost collapsed ancestor so the active indicator stays visible.
 */
export function resolveVisibleActiveKey(
  entries: readonly OutlineEntry[],
  activeKey: string | null,
  collapsedKeys: ReadonlySet<string>,
): string | null {
  if (activeKey === null) {
    return null;
  }
  const entry = entries.find((candidate) => candidate.key === activeKey);
  if (entry === undefined) {
    return null;
  }
  for (const ancestorKey of entry.ancestorKeys) {
    if (collapsedKeys.has(ancestorKey)) {
      return ancestorKey;
    }
  }
  return entry.key;
}

export function findOutlineTextMatchRanges(
  text: string,
  normalizedQuery: string,
): readonly OutlineTextMatchRange[] {
  if (normalizedQuery.length === 0 || text.length === 0) {
    return Object.freeze([]);
  }
  const lowerText = text.toLocaleLowerCase();
  const ranges: OutlineTextMatchRange[] = [];
  let cursor = 0;
  while (cursor <= lowerText.length - normalizedQuery.length) {
    const found = lowerText.indexOf(normalizedQuery, cursor);
    if (found === -1) {
      break;
    }
    const end = found + normalizedQuery.length;
    ranges.push(Object.freeze({ start: found, end }));
    cursor = end;
  }
  return Object.freeze(ranges);
}

/**
 * Filters outline entries by `maxLevel` and case-insensitive substring `query`.
 * Matching entries keep their ancestor chain visible so hierarchy context is preserved.
 */
export function filterOutlineEntries(
  entries: readonly OutlineEntry[],
  options: {
    readonly query?: string;
    readonly maxLevel?: OutlineHeadingLevel;
    readonly untitledFallbackText?: string;
  },
): OutlineFilterResult {
  const query = (options.query ?? "").trim();
  const normalizedQuery = query.toLocaleLowerCase();
  const maxLevel = options.maxLevel ?? 6;
  const visibleKeys = new Set<string>();
  const directMatchKeys = new Set<string>();
  const matchRangesByKey = new Map<string, readonly OutlineTextMatchRange[]>();

  if (normalizedQuery.length === 0) {
    for (const entry of entries) {
      if (entry.level <= maxLevel) {
        visibleKeys.add(entry.key);
      }
    }
    return Object.freeze({
      query,
      maxLevel,
      visibleKeys,
      directMatchKeys,
      matchRangesByKey,
    });
  }

  for (const entry of entries) {
    if (entry.level > maxLevel) {
      continue;
    }
    const searchable =
      entry.text.length > 0 ? entry.text : (options.untitledFallbackText ?? "");
    const ranges = findOutlineTextMatchRanges(searchable, normalizedQuery);
    if (ranges.length === 0) {
      continue;
    }
    directMatchKeys.add(entry.key);
    matchRangesByKey.set(entry.key, ranges);
    visibleKeys.add(entry.key);
    for (const ancestorKey of entry.ancestorKeys) {
      visibleKeys.add(ancestorKey);
    }
  }

  return Object.freeze({
    query,
    maxLevel,
    visibleKeys,
    directMatchKeys,
    matchRangesByKey,
  });
}
