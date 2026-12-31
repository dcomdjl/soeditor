import type { LexicalEditor } from "lexical";

import {
  createTableDomGestureArbiter,
  type TableDomGestureArbiter,
} from "./dom/gesture-arbiter.js";

export interface TableDomGestureArbiterLease {
  readonly arbiter: TableDomGestureArbiter;
  release(): void;
}

interface EditorArbiterEntry {
  readonly arbiter: TableDomGestureArbiter;
  leases: number;
}

const EDITOR_ARBITERS = new WeakMap<LexicalEditor, EditorArbiterEntry>();

/**
 * Product-level editor lifetime owner for the otherwise runtime-agnostic DOM
 * gesture primitive. It shares one arbiter between optional Controls/Resize
 * extensions without turning `interaction/dom/*` into a Lexical runtime.
 */
export function acquireTableDomGestureArbiter(
  editor: LexicalEditor,
): TableDomGestureArbiterLease {
  let entry = EDITOR_ARBITERS.get(editor);
  if (entry === undefined) {
    entry = {
      arbiter: createTableDomGestureArbiter(),
      leases: 0,
    };
    EDITOR_ARBITERS.set(editor, entry);
  }
  entry.leases += 1;
  let released = false;
  return Object.freeze({
    arbiter: entry.arbiter,
    release() {
      if (released) {
        return;
      }
      released = true;
      const current = EDITOR_ARBITERS.get(editor);
      if (current !== entry) {
        return;
      }
      current.leases -= 1;
      if (current.leases === 0) {
        current.arbiter.cancelActive();
        EDITOR_ARBITERS.delete(editor);
      }
    },
  });
}
