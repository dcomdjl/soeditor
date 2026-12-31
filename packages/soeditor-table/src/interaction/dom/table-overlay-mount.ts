import { getExtensionDependencyFromEditor } from "@lexical/extension";
import type { LexicalEditor } from "lexical";

import type { TableVisibilityPolicy } from "../../config/types.js";
import { TableExtension } from "../../extension.js";
import { acquireTableDomGestureArbiter } from "../table-dom-runtime.js";
import type { TableDomGestureArbiter } from "./gesture-arbiter.js";

export interface TableOverlayMount {
  readonly visibility: TableVisibilityPolicy;
  readonly arbiter: TableDomGestureArbiter;
  /** Release the single-mount claim and the shared gesture arbiter lease. */
  release(): void;
}

const MOUNTED = new WeakMap<LexicalEditor, Set<string>>();

/**
 * The shared mount skeleton of the DOM Controls/Resize overlays: one view of
 * each kind per editor, the editor's Table visibility policy, and the shared
 * gesture arbiter that keeps their pointer sessions exclusive.
 */
export function acquireTableOverlayMount(
  editor: LexicalEditor,
  kind: "controls" | "resize",
): TableOverlayMount {
  const mounted = MOUNTED.get(editor) ?? new Set<string>();
  if (mounted.has(kind)) throw new Error(`Table ${kind} UI is already mounted`);
  const visibility = getExtensionDependencyFromEditor(editor, TableExtension)
    .output.visibility;
  const lease = acquireTableDomGestureArbiter(editor);
  mounted.add(kind);
  MOUNTED.set(editor, mounted);
  let released = false;
  return Object.freeze({
    visibility,
    arbiter: lease.arbiter,
    release() {
      if (released) return;
      released = true;
      mounted.delete(kind);
      lease.release();
    },
  });
}

/**
 * Observe the root, the active table and its scroll viewport with one
 * ResizeObserver, re-targeting only when the measured elements change.
 */
export function createTableGeometryObserver(onResize: () => void) {
  let observer: ResizeObserver | null = null;
  let root: HTMLElement | null = null;
  let table: HTMLElement | null = null;
  let viewport: HTMLElement | null = null;
  return Object.freeze({
    attach(nextRoot: HTMLElement): void {
      this.disconnect();
      const view = nextRoot.ownerDocument.defaultView;
      if (view?.ResizeObserver === undefined) return;
      root = nextRoot;
      observer = new view.ResizeObserver(onResize);
      observer.observe(nextRoot);
    },
    observe(nextTable: HTMLElement, nextViewport: HTMLElement): void {
      if (observer === null || root === null) return;
      if (table === nextTable && viewport === nextViewport) return;
      observer.disconnect();
      observer.observe(root);
      observer.observe(nextTable);
      if (nextViewport !== root && nextViewport !== nextTable) {
        // CSS zoom can move every control without changing the local content box.
        // Keep the normal table observation for sub-pixel changes.
        const entry = root.ownerDocument.defaultView?.ResizeObserverEntry;
        const supportsPixels =
          entry && "devicePixelContentBoxSize" in entry.prototype;
        observer.observe(nextViewport, {
          box: supportsPixels ? "device-pixel-content-box" : "content-box",
        });
      }
      table = nextTable;
      viewport = nextViewport;
    },
    /** Stop observing until the next `observe`; the observer stays attached. */
    forget(): void {
      observer?.disconnect();
      table = null;
      viewport = null;
    },
    disconnect(): void {
      observer?.disconnect();
      observer = null;
      root = null;
      table = null;
      viewport = null;
    },
  });
}
