import type {
  ParagraphPlaceholder,
  ParagraphTextRun,
} from "@soeditor/render-kernel";

/** Backend-validated collections used throughout one paragraph build. */
export interface NormalizedParagraphInput {
  readonly runs: readonly ParagraphTextRun[];
  readonly placeholders: readonly ParagraphPlaceholder[];
}
