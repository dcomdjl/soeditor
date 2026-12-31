import { effect, signal, type ReadonlySignal } from "@lexical/extension";
import { TableNode } from "@lexical/table";
import {
  $nodesOfType,
  HISTORY_MERGE_TAG,
  SKIP_DOM_SELECTION_TAG,
  type LexicalEditor,
} from "lexical";

/**
 * Validate a host capability gate. Gates are Lexical signals so the owning
 * Extension, not the host, knows when presentation must be re-derived.
 */
export function normalizeTableGate(
  gate: ReadonlySignal<boolean> | undefined,
  fallback: boolean,
  name: string,
): ReadonlySignal<boolean> {
  if (gate === undefined) return signal(fallback);
  if (
    gate === null ||
    typeof gate !== "object" ||
    typeof (gate as { peek?: unknown }).peek !== "function"
  )
    throw new TypeError(`${name} must be a ReadonlySignal<boolean>`);
  return gate;
}

/**
 * Re-derive every table's presentation whenever one of the gates changes
 * (hidden-row visibility, resize or structure editing). Marking each
 * TableNode dirty re-runs the DOM border/visibility compilers and the Canvas
 * adapter from the same snapshot in one update; no document state changes
 * and no undo entry is added.
 */
export function registerTablePresentationGate(
  editor: LexicalEditor,
  gate: ReadonlySignal<boolean>,
): () => void {
  let initial = true;
  return effect(() => {
    void gate.value;
    if (initial) {
      initial = false;
      return;
    }
    editor.update(
      () => {
        for (const table of $nodesOfType(TableNode)) table.markDirty();
      },
      { discrete: true, tag: [SKIP_DOM_SELECTION_TAG, HISTORY_MERGE_TAG] },
    );
  });
}
