import type { ParagraphStyleSpec, TextStyleSpec } from "../graphics/types.js";

/**
 * Canonical paragraph-wide typography compiled before shaping.
 *
 * Kept separate from aggregate layout DTOs so text-style compilation does not
 * depend back on the complete layout model.
 */
export interface ResolvedParagraphTypography {
  readonly fingerprint: string;
  readonly textStyle: TextStyleSpec;
  readonly paragraphStyle?: ParagraphStyleSpec;
  readonly declaredLineHeight: number;
}
