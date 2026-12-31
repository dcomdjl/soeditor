export {
  createOutlineExtension,
  getOutlineOutput,
  OutlineExtension,
} from "./extension.js";
export {
  MOVE_OUTLINE_SECTION_COMMAND,
  NAVIGATE_OUTLINE_HEADING_COMMAND,
  REMOVE_OUTLINE_HEADING_COMMAND,
  RENAME_OUTLINE_HEADING_COMMAND,
  SET_OUTLINE_HEADING_LEVEL_COMMAND,
} from "./editing/commands.js";
export type {
  MoveOutlineSectionPayload,
  NavigateOutlineHeadingPayload,
  RemoveOutlineHeadingPayload,
  RenameOutlineHeadingPayload,
  SetOutlineHeadingLevelPayload,
} from "./editing/commands.js";
export {
  EMPTY_OUTLINE_SNAPSHOT,
  readOutlineSnapshotFromState,
} from "./headless/snapshot.js";
export {
  $planOutlineSectionMove,
  $resolveOutlineSectionRange,
  findAdjacentSiblingSectionTarget,
} from "./model/section.js";
export type { OutlineSectionMovePlan } from "./model/section.js";
export {
  BUILT_IN_HEADING_OUTLINE_SOURCE,
  BUILT_IN_HEADING_SOURCE_ID,
  clampOutlineHeadingLevel,
  DEFAULT_HEADING_CAPABILITIES,
  DEFAULT_MAX_OUTLINE_ENTRIES,
  DEFAULT_OUTLINE_CONFIG,
  headingTagToLevel,
  isOutlineHeadingLevel,
  levelToHeadingTag,
  normalizeOutlineConfig,
  READONLY_SOURCE_CAPABILITIES,
} from "./model/sources.js";
export {
  createOutlineSlugBase,
  filterOutlineEntries,
  findOutlineTextMatchRanges,
  resolveOutlineActivePath,
  resolveVisibleActiveKey,
} from "./model/tree.js";
export type {
  OutlineActionResult,
  OutlineActionStatus,
  OutlineConfig,
  OutlineDiagnostic,
  OutlineDiagnosticCode,
  OutlineEntry,
  OutlineEntryCapabilities,
  OutlineFilterResult,
  OutlineHeadingLevel,
  OutlineItem,
  OutlineLevelCounts,
  OutlineLevelStepOptions,
  OutlineMoveDirection,
  OutlineMoveOptions,
  OutlineMovePosition,
  OutlineNavigationOptions,
  OutlineOutput,
  OutlineRemoveMode,
  OutlineRemoveOptions,
  OutlineRenameOptions,
  OutlineSectionRange,
  OutlineSelectionPlacement,
  OutlineSetLevelOptions,
  OutlineSnapshot,
  OutlineSource,
  OutlineSourceMatch,
  OutlineTextMatchRange,
  ResolvedOutlineConfig,
} from "./model/types.js";
