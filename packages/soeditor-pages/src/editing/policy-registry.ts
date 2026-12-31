import type { LexicalEditor } from "lexical";

import {
  DEFAULT_PAGES_EDITING_POLICY,
  type PagesEditingPolicy,
} from "../model/page-policy.js";
import type {
  PageFormat,
  PageMargins,
  PageSize,
} from "../model/page-format.js";

export interface PagesRuntimeConfigSnapshot {
  readonly defaultFormat: PageFormat;
  readonly sizePresets: Readonly<Record<string, PageSize>>;
  readonly marginPresets: Readonly<Record<string, PageMargins>>;
  readonly editingPolicy: PagesEditingPolicy;
  readonly showCropMarks: boolean;
  readonly showEditingGuides: boolean;
  readonly showBreakMarkers: boolean;
  readonly showSectionMarkers: boolean;
}

const runtimeConfigByEditor = new WeakMap<
  LexicalEditor,
  PagesRuntimeConfigSnapshot
>();

export function registerPagesRuntimeConfig(
  editor: LexicalEditor,
  snapshot: PagesRuntimeConfigSnapshot,
): () => void {
  runtimeConfigByEditor.set(editor, snapshot);
  return () => {
    if (runtimeConfigByEditor.get(editor) === snapshot) {
      runtimeConfigByEditor.delete(editor);
    }
  };
}

export function getPagesRuntimeConfig(
  editor: LexicalEditor,
): PagesRuntimeConfigSnapshot | null {
  return runtimeConfigByEditor.get(editor) ?? null;
}

export function getPagesEditingPolicy(
  editor: LexicalEditor,
): PagesEditingPolicy {
  return (
    runtimeConfigByEditor.get(editor)?.editingPolicy ??
    DEFAULT_PAGES_EDITING_POLICY
  );
}
