export {
  DEFAULT_WORD_SELECTION_CONFIG,
  WordSelectionExtension,
  type WordSelectionConfig,
} from "./extension.js";
export {
  SELECT_WORD_AT_POINT_COMMAND,
  SELECT_WORD_AT_SELECTION_COMMAND,
  type SelectWordAtPointPayload,
  type SelectWordAtSelectionPayload,
  type WordSelectionPoint,
} from "./editing/commands.js";
export {
  $resolveWordRangeAtPoint,
  $selectWordAtPoint,
  $selectWordAtSelection,
  type WordSelectionRange,
} from "./editing/selection.js";
export {
  resolveWordBoundary,
  type WordAffinity,
  type WordBoundaryKind,
  type WordBoundaryOptions,
  type WordBoundaryRange,
} from "./model/word-boundary.js";
