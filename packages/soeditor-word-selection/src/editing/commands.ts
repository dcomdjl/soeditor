import { createCommand } from "lexical";
import type { WordAffinity } from "../model/word-boundary.js";

export interface WordSelectionPoint {
  readonly key: string;
  readonly offset: number;
  readonly type: "text" | "element";
}

export interface SelectWordAtPointPayload {
  readonly point: WordSelectionPoint;
  readonly affinity?: WordAffinity;
  readonly locale?: string;
  readonly selectTrailingWhitespace?: boolean;
}

export interface SelectWordAtSelectionPayload {
  readonly affinity?: WordAffinity;
  readonly locale?: string;
  readonly selectTrailingWhitespace?: boolean;
}

/** Select the word at an explicit Lexical point using Google Docs word boundaries. */
export const SELECT_WORD_AT_POINT_COMMAND =
  createCommand<SelectWordAtPointPayload>("SELECT_WORD_AT_POINT_COMMAND");

/** Select the word around the current Lexical RangeSelection focus point. */
export const SELECT_WORD_AT_SELECTION_COMMAND = createCommand<
  SelectWordAtSelectionPayload | undefined
>("SELECT_WORD_AT_SELECTION_COMMAND");
