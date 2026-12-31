import { getExtensionDependencyFromEditor } from "@lexical/extension";
import { $getSelection, $isRangeSelection, type LexicalEditor } from "lexical";
import {
  getEditorSurfaceSource,
  getSurfaceCompositionSource,
} from "@soeditor/core/surface";
import {
  $getTableEditingState,
  type TableEditingState,
} from "../../editing/state.js";
import { TableEditingPluginExtension } from "../../editing/extension.js";
import { canMutateTable } from "../../config/gates.js";
import {
  INSERT_TABLE_ROW_COMMAND,
  INSERT_TABLE_COLUMN_COMMAND,
  DELETE_TABLE_ROW_COMMAND,
  DELETE_TABLE_COLUMN_COMMAND,
  MERGE_TABLE_CELLS_COMMAND,
  UNMERGE_TABLE_CELL_COMMAND,
} from "../../editing/commands.js";
import {
  CLEAR_TABLE_CELL_CONTENTS_COMMAND,
  DELETE_TABLE_COMMAND,
  INSERT_TABLE_PARAGRAPH_COMMAND,
} from "../../editing/table-actions.js";
import {
  $getCurrentTablePropertiesTarget,
  SET_TABLE_CELL_PROPERTIES_COMMAND,
  SET_TABLE_PROPERTIES_COMMAND,
  type TableCellPropertiesPatch,
  type TablePropertiesPatch,
  type TablePropertiesTarget,
} from "../../editing/properties.js";
import { createTableAuthoringController } from "../authoring/controller.js";
import { registerTableResources } from "../dom/lifecycle.js";

export type TableToolbarAction =
  | "insert-row-before"
  | "insert-row-after"
  | "insert-column-before"
  | "insert-column-after"
  | "delete-row"
  | "delete-column"
  | "merge-cells"
  | "unmerge-cell"
  | "clear-cells"
  | "delete-table"
  | "paragraph-before"
  | "paragraph-after";

export interface TableToolbarActionState {
  readonly enabled: boolean;
  readonly reason: string | null;
}
export interface TableToolbarSnapshot {
  readonly target: TablePropertiesTarget;
  readonly state: TableEditingState;
  readonly actions: Readonly<
    Record<TableToolbarAction, TableToolbarActionState>
  >;
  readonly canAuthor: boolean;
}
export interface TableToolbarOptions {
  /** Host UI permission, independent of the Editing command policy. */
  readonly isEnabled?: () => boolean;
  readonly isAuthoringEnabled?: () => boolean;
}
export type TableToolbarResult = "applied" | "unavailable" | "rejected";
export type TableToolbarPropertiesAction =
  | { readonly kind: "table"; readonly patch: TablePropertiesPatch }
  | { readonly kind: "cells"; readonly patch: TableCellPropertiesPatch };

function permitted(gate: (() => boolean) | undefined): boolean {
  return gate?.() ?? true;
}

/** Derived receipts only: selection, mutations and history remain in Lexical. */
export function createTableToolbarController(
  editor: LexicalEditor,
  options: TableToolbarOptions = {},
) {
  const editing = getExtensionDependencyFromEditor(
    editor,
    TableEditingPluginExtension,
  ).output;
  const enabled = () => permitted(options.isEnabled);
  const authoring = createTableAuthoringController(editor, {
    isEnabled: () => enabled() && permitted(options.isAuthoringEnabled),
  });
  const listeners = new Set<() => void>();
  let snapshot: TableToolbarSnapshot | null = null;
  let mounted = false;
  let disposed = false;
  let cleanup: (() => void) | null = null;
  let dismissedTarget: TablePropertiesTarget | null = null;

  function publish(next: TableToolbarSnapshot | null) {
    if (JSON.stringify(snapshot) === JSON.stringify(next)) return;
    snapshot = next;
    for (const listener of [...listeners]) listener();
  }
  function read(): TableToolbarSnapshot | null {
    // Readonly or composing editors show no table toolbar at all.
    if (!enabled() || !canMutateTable(editor)) return null;
    const selection = $getSelection();
    // Text selections belong to the text formatting toolbar.
    if ($isRangeSelection(selection) && !selection.isCollapsed()) return null;
    const state = $getTableEditingState();
    const target = $getCurrentTablePropertiesTarget();
    if (state === null || target === null) return null;
    if (dismissedTarget !== null) {
      if (JSON.stringify(target) === JSON.stringify(dismissedTarget))
        return null;
      dismissedTarget = null;
    }
    const structureReason = editing.isStructureEditingEnabled()
      ? null
      : "当前不允许修改表格结构";
    const action = (reason: string | null): TableToolbarActionState =>
      Object.freeze({ enabled: reason === null, reason });
    return Object.freeze({
      target,
      state,
      canAuthor: permitted(options.isAuthoringEnabled),
      actions: Object.freeze({
        "insert-row-before": action(structureReason),
        "insert-row-after": action(structureReason),
        "insert-column-before": action(structureReason),
        "insert-column-after": action(structureReason),
        "delete-row": action(structureReason),
        "delete-column": action(structureReason),
        "delete-table": action(structureReason),
        "merge-cells": action(
          structureReason ??
            (state.canMerge ? null : "请选择同一表格中的相邻矩形单元格区域"),
        ),
        "unmerge-cell": action(
          structureReason ??
            (state.canUnmerge ? null : "请选择一个已合并的单元格"),
        ),
        "clear-cells": action(
          state.selectedCellCount > 1 ? null : "请选择多个单元格",
        ),
        "paragraph-before": action(null),
        "paragraph-after": action(null),
      }),
    });
  }
  function refresh() {
    if (!mounted || disposed) return;
    const next = editor.read("latest", read);
    const session = authoring.getSnapshot().session;
    publish(next);
    if (
      session !== null &&
      (next === null ||
        session.target.tableKey !== next.target.tableKey ||
        session.target.cells.length !== next.target.cells.length ||
        session.target.cells.some(
          (cell, index) => cell.cellKey !== next.target.cells[index]?.cellKey,
        ))
    )
      authoring.close(session.id);
  }
  return {
    authoring,
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      if (disposed) throw new Error("Table toolbar controller is disposed");
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    mount() {
      if (disposed || mounted)
        throw new Error("Table toolbar cannot mount twice or after disposal");
      mounted = true;
      let release: (() => void) | undefined;
      try {
        const surfaceSource = getEditorSurfaceSource(editor);
        const compositionSource = getSurfaceCompositionSource(editor);
        let lastSessionId = (() => {
          const snap = surfaceSource.getSnapshot();
          return snap.status === "mounted" ? snap.sessionId : null;
        })();
        release = registerTableResources(
          () => authoring.mount(),
          () => editor.registerUpdateListener(refresh),
          () => editor.registerEditableListener(refresh),
          () => compositionSource.subscribe(refresh),
          () =>
            surfaceSource.subscribe(() => {
              const snap = surfaceSource.getSnapshot();
              const nextSessionId =
                snap.status === "mounted" ? snap.sessionId : null;
              if (nextSessionId !== lastSessionId) {
                lastSessionId = nextSessionId;
                dismissedTarget = null;
                refresh();
              }
            }),
          () =>
            editor.registerRootListener((root, previous) => {
              if (root !== previous) {
                dismissedTarget = null;
                refresh();
              }
            }),
        );
        refresh();
      } catch (error) {
        mounted = false;
        release?.();
        throw error;
      }
      let active = true;
      cleanup = () => {
        if (!active) return;
        active = false;
        mounted = false;
        cleanup = null;
        dismissedTarget = null;
        try {
          release?.();
        } finally {
          publish(null);
        }
      };
      return cleanup;
    },
    close() {
      dismissedTarget = snapshot?.target ?? null;
      const session = authoring.getSnapshot().session;
      if (session !== null) authoring.close(session.id);
      publish(null);
    },
    reopen() {
      dismissedTarget = null;
      refresh();
    },
    execute(
      receipt: TableToolbarSnapshot,
      action: TableToolbarAction,
    ): TableToolbarResult {
      refresh();
      if (!mounted || disposed || receipt !== snapshot) return "unavailable";
      if (!snapshot.actions[action]?.enabled) return "rejected";
      let applied = false;
      editor.update(
        () => {
          // Native menus may move DOM focus, but cannot retarget a stale action.
          if (JSON.stringify(read()) !== JSON.stringify(receipt)) return;
          const target = { tableKey: receipt.target.tableKey };
          switch (action) {
            case "insert-row-before":
            case "insert-row-after":
              applied = editor.dispatchCommand(INSERT_TABLE_ROW_COMMAND, {
                ...target,
                side: action === "insert-row-before" ? "before" : "after",
              });
              break;
            case "insert-column-before":
            case "insert-column-after":
              applied = editor.dispatchCommand(INSERT_TABLE_COLUMN_COMMAND, {
                ...target,
                side: action === "insert-column-before" ? "before" : "after",
              });
              break;
            case "delete-row":
              applied = editor.dispatchCommand(
                DELETE_TABLE_ROW_COMMAND,
                target,
              );
              break;
            case "delete-column":
              applied = editor.dispatchCommand(
                DELETE_TABLE_COLUMN_COMMAND,
                target,
              );
              break;
            case "merge-cells":
              applied = editor.dispatchCommand(
                MERGE_TABLE_CELLS_COMMAND,
                target,
              );
              break;
            case "unmerge-cell":
              applied = editor.dispatchCommand(
                UNMERGE_TABLE_CELL_COMMAND,
                target,
              );
              break;
            case "clear-cells":
              applied = editor.dispatchCommand(
                CLEAR_TABLE_CELL_CONTENTS_COMMAND,
                target,
              );
              break;
            case "delete-table":
              applied = editor.dispatchCommand(DELETE_TABLE_COMMAND, target);
              break;
            case "paragraph-before":
            case "paragraph-after":
              applied = editor.dispatchCommand(INSERT_TABLE_PARAGRAPH_COMMAND, {
                ...target,
                side: action === "paragraph-before" ? "before" : "after",
              });
              break;
          }
        },
        { discrete: true },
      );
      return applied ? "applied" : "rejected";
    },
    applyProperties(
      receipt: TableToolbarSnapshot,
      action: TableToolbarPropertiesAction,
    ): TableToolbarResult {
      refresh();
      if (!mounted || disposed || receipt !== snapshot) return "unavailable";
      if (!snapshot.canAuthor) return "rejected";
      let applied = false;
      editor.update(
        () => {
          if (JSON.stringify(read()) !== JSON.stringify(receipt)) return;
          applied =
            action.kind === "table"
              ? editor.dispatchCommand(SET_TABLE_PROPERTIES_COMMAND, {
                  target: receipt.target,
                  patch: action.patch,
                })
              : editor.dispatchCommand(SET_TABLE_CELL_PROPERTIES_COMMAND, {
                  target: receipt.target,
                  patch: action.patch,
                });
        },
        { discrete: true },
      );
      return applied ? "applied" : "rejected";
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      try {
        cleanup?.();
      } finally {
        try {
          authoring.dispose();
        } finally {
          listeners.clear();
        }
      }
    },
  };
}
export type TableToolbarController = ReturnType<
  typeof createTableToolbarController
>;
