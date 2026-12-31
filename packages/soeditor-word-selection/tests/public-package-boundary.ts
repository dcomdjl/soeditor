import {
  $resolveWordRangeAtPoint,
  $selectWordAtPoint,
  $selectWordAtSelection,
  DEFAULT_WORD_SELECTION_CONFIG,
  resolveWordBoundary,
  SELECT_WORD_AT_POINT_COMMAND,
  SELECT_WORD_AT_SELECTION_COMMAND,
  WordSelectionExtension,
  type SelectWordAtPointPayload,
  type SelectWordAtSelectionPayload,
  type WordAffinity,
  type WordBoundaryKind,
  type WordBoundaryOptions,
  type WordBoundaryRange,
  type WordSelectionConfig,
  type WordSelectionPoint,
  type WordSelectionRange,
} from "../src/index.js";

export type WordSelectionBoundarySmoke = {
  readonly extension: typeof WordSelectionExtension;
  readonly config: WordSelectionConfig;
  readonly commands: readonly [
    typeof SELECT_WORD_AT_POINT_COMMAND,
    typeof SELECT_WORD_AT_SELECTION_COMMAND,
  ];
  readonly payloads: readonly [
    SelectWordAtPointPayload,
    SelectWordAtSelectionPayload,
  ];
  readonly point: WordSelectionPoint;
  readonly range: WordSelectionRange;
  readonly affinity: WordAffinity;
  readonly kind: WordBoundaryKind;
  readonly options: WordBoundaryOptions;
  readonly boundary: WordBoundaryRange;
};

void [
  DEFAULT_WORD_SELECTION_CONFIG,
  WordSelectionExtension,
  SELECT_WORD_AT_POINT_COMMAND,
  SELECT_WORD_AT_SELECTION_COMMAND,
  $resolveWordRangeAtPoint,
  $selectWordAtPoint,
  $selectWordAtSelection,
  resolveWordBoundary,
];
