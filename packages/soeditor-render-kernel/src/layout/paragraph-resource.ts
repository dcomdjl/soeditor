import type { ParagraphArtifact } from "../graphics/types.js";

/** Stable layout-local reference to one authoritative paragraph artifact. */
export interface ParagraphLayoutResource {
  readonly key: string;
  readonly fingerprint: string;
  readonly artifact: ParagraphArtifact;
}
