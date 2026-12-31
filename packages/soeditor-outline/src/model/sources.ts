import { $isHeadingNode, type HeadingTagType } from "@lexical/rich-text";
import type { LexicalNode } from "lexical";

import type {
  OutlineConfig,
  OutlineEntryCapabilities,
  OutlineHeadingLevel,
  OutlineSource,
  OutlineSourceMatch,
  ResolvedOutlineConfig,
} from "./types.js";

export const DEFAULT_MAX_OUTLINE_ENTRIES = 2_000;
export const BUILT_IN_HEADING_SOURCE_ID = "@soeditor/outline/heading";

export const DEFAULT_OUTLINE_CONFIG: ResolvedOutlineConfig = Object.freeze({
  maxEntries: DEFAULT_MAX_OUTLINE_ENTRIES,
  includeEmptyHeadings: true,
  includeNestedHeadings: true,
  minLevel: 1,
  maxLevel: 6,
  includeBuiltInHeadingSource: true,
});

export const DEFAULT_HEADING_CAPABILITIES: OutlineEntryCapabilities =
  Object.freeze({
    navigate: true,
    rename: true,
    setLevel: true,
    remove: true,
    moveSection: true,
    copyLink: true,
  });

export const READONLY_SOURCE_CAPABILITIES: OutlineEntryCapabilities =
  Object.freeze({
    navigate: true,
    rename: false,
    setLevel: false,
    remove: false,
    moveSection: false,
    copyLink: true,
  });

export function isOutlineHeadingLevel(
  value: unknown,
): value is OutlineHeadingLevel {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 6
  );
}

export function clampOutlineHeadingLevel(value: number): OutlineHeadingLevel {
  if (!Number.isFinite(value)) {
    return 1;
  }
  const rounded = Math.round(value);
  if (rounded <= 1) return 1;
  if (rounded >= 6) return 6;
  return rounded as OutlineHeadingLevel;
}

export function headingTagToLevel(tag: string): OutlineHeadingLevel {
  if (tag.length === 2 && tag[0] === "h") {
    const level = Number(tag[1]);
    if (isOutlineHeadingLevel(level)) {
      return level;
    }
  }
  throw new Error(`@soeditor/outline received unsupported heading tag: ${tag}`);
}

export function levelToHeadingTag(level: OutlineHeadingLevel): HeadingTagType {
  return `h${level}` as HeadingTagType;
}

export function normalizeOutlineEntryCapabilities(
  partial: Partial<OutlineEntryCapabilities> | undefined,
  defaults: OutlineEntryCapabilities,
  isTopLevel: boolean,
): OutlineEntryCapabilities {
  return Object.freeze({
    navigate: partial?.navigate ?? defaults.navigate,
    rename: partial?.rename ?? defaults.rename,
    setLevel: partial?.setLevel ?? defaults.setLevel,
    remove: partial?.remove ?? defaults.remove,
    moveSection: isTopLevel
      ? (partial?.moveSection ?? defaults.moveSection)
      : false,
    copyLink: partial?.copyLink ?? defaults.copyLink,
  });
}

export function validateOutlineSource(source: OutlineSource): OutlineSource {
  if (
    typeof source !== "object" ||
    source === null ||
    typeof source.id !== "string" ||
    source.id.trim().length === 0
  ) {
    throw new TypeError("@soeditor/outline source requires a non-empty id");
  }
  if (typeof source.match !== "function") {
    throw new TypeError(
      `@soeditor/outline source "${source.id}" requires a match(node) function`,
    );
  }
  if (
    source.priority !== undefined &&
    (typeof source.priority !== "number" || !Number.isFinite(source.priority))
  ) {
    throw new RangeError(
      `@soeditor/outline source "${source.id}" priority must be a finite number`,
    );
  }
  return source;
}

export function normalizeOutlineConfig(config?: OutlineConfig): Readonly<{
  readonly resolved: ResolvedOutlineConfig;
  readonly sources: readonly OutlineSource[];
}> {
  if (config === undefined) {
    return Object.freeze({
      resolved: DEFAULT_OUTLINE_CONFIG,
      sources: Object.freeze([BUILT_IN_HEADING_OUTLINE_SOURCE]),
    });
  }
  const maxEntries = config.maxEntries ?? DEFAULT_OUTLINE_CONFIG.maxEntries;
  if (
    typeof maxEntries !== "number" ||
    !Number.isInteger(maxEntries) ||
    maxEntries < 1
  ) {
    throw new RangeError(
      "@soeditor/outline maxEntries must be a positive integer",
    );
  }
  const minLevel = config.minLevel ?? DEFAULT_OUTLINE_CONFIG.minLevel;
  const maxLevel = config.maxLevel ?? DEFAULT_OUTLINE_CONFIG.maxLevel;
  if (!isOutlineHeadingLevel(minLevel) || !isOutlineHeadingLevel(maxLevel)) {
    throw new RangeError(
      "@soeditor/outline minLevel and maxLevel must be integers between 1 and 6",
    );
  }
  if (minLevel > maxLevel) {
    throw new RangeError("@soeditor/outline minLevel must not exceed maxLevel");
  }
  const includeEmptyHeadings =
    config.includeEmptyHeadings ?? DEFAULT_OUTLINE_CONFIG.includeEmptyHeadings;
  const includeNestedHeadings =
    config.includeNestedHeadings ??
    DEFAULT_OUTLINE_CONFIG.includeNestedHeadings;
  const includeBuiltInHeadingSource =
    config.includeBuiltInHeadingSource ??
    DEFAULT_OUTLINE_CONFIG.includeBuiltInHeadingSource;

  const sources: OutlineSource[] = [];
  const seenIds = new Set<string>();
  if (includeBuiltInHeadingSource) {
    sources.push(BUILT_IN_HEADING_OUTLINE_SOURCE);
    seenIds.add(BUILT_IN_HEADING_OUTLINE_SOURCE.id);
  }
  if (config.sources !== undefined) {
    for (const rawSource of config.sources) {
      const source = validateOutlineSource(rawSource);
      if (seenIds.has(source.id)) {
        throw new Error(
          `@soeditor/outline duplicate source id: "${source.id}"`,
        );
      }
      seenIds.add(source.id);
      sources.push(source);
    }
  }
  sortOutlineSourcesInPlace(sources);

  return Object.freeze({
    resolved: Object.freeze({
      maxEntries,
      includeEmptyHeadings,
      includeNestedHeadings,
      minLevel,
      maxLevel,
      includeBuiltInHeadingSource,
    }),
    sources: Object.freeze(sources),
  });
}

export function sortOutlineSourcesInPlace(sources: OutlineSource[]): void {
  sources.sort((a, b) => {
    const priorityDiff = (b.priority ?? 0) - (a.priority ?? 0);
    if (priorityDiff !== 0) {
      return priorityDiff;
    }
    return a.id.localeCompare(b.id);
  });
}

export const BUILT_IN_HEADING_OUTLINE_SOURCE: OutlineSource = Object.freeze({
  id: BUILT_IN_HEADING_SOURCE_ID,
  priority: 0,
  match(node: LexicalNode): OutlineSourceMatch | null {
    if (!$isHeadingNode(node)) {
      return null;
    }
    return {
      kind: "heading",
      level: headingTagToLevel(node.getTag()),
      text: node.getTextContent().trim(),
      capabilities: DEFAULT_HEADING_CAPABILITIES,
    };
  },
});
