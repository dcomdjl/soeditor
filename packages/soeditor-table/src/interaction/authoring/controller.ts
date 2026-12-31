import { type LexicalEditor, type LexicalCommand } from "lexical";
import {
  $getCurrentTablePropertiesTarget,
  $readTablePropertiesTarget,
  SET_TABLE_CELL_PROPERTIES_COMMAND,
  SET_TABLE_PROPERTIES_COMMAND,
  type TablePropertiesTarget,
} from "../../editing/properties.js";
import { registerTableResources } from "../dom/lifecycle.js";
import {
  $readTableRowPropertiesTarget,
  $isTableRowPropertiesTargetCurrent,
  SET_TABLE_ROW_PROPERTIES_COMMAND,
  type TableRowPropertiesTarget,
} from "../../editing/row-properties.js";
import type { TableRowProperties } from "../../document/row-properties.js";
import { canMutateTable } from "../../config/gates.js";
import { $resolveTableTopology } from "../../document/live-table-topology.js";
import {
  $getTableBatchInsertState,
  BATCH_INSERT_TABLE_CELLS_COMMAND,
  type TableBatchInsertState,
  type TableBatchInsertNaming,
  type TableBatchInsertOrder,
} from "../../editing/batch-insert.js";

export interface TableAuthoringSession {
  readonly id: number;
  readonly target: TablePropertiesTarget;
  readonly conflict: boolean;
  readonly batch: TableBatchInsertState | null;
  readonly rows: TableRowPropertiesTarget | null;
}

export interface TableAuthoringSnapshot {
  readonly target: TablePropertiesTarget | null;
  readonly editable: boolean;
  readonly session: TableAuthoringSession | null;
}

export type TableAuthoringResult =
  "applied" | "unavailable" | "conflict" | "rejected";

type CommandPayload<T> = T extends LexicalCommand<infer P> ? P : never;
export type TableAuthoringCellPatch = CommandPayload<
  typeof SET_TABLE_CELL_PROPERTIES_COMMAND
>["patch"];
export type TableAuthoringTablePatch = CommandPayload<
  typeof SET_TABLE_PROPERTIES_COMMAND
>["patch"];

function sameTarget(
  a: TablePropertiesTarget | null,
  b: TablePropertiesTarget | null,
): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** A view session pins only a receipt; document and selection stay in Lexical. */
export interface TableAuthoringOptions {
  readonly isEnabled?: () => boolean;
}

export function createTableAuthoringController(
  editor: LexicalEditor,
  options: TableAuthoringOptions = {},
) {
  const listeners = new Set<() => void>();
  let snapshot: TableAuthoringSnapshot = Object.freeze({
    target: null,
    editable: false,
    session: null,
  });
  let disposed = false;
  let mounted = false;
  let cleanup: (() => void) | null = null;
  let nextSession = 0;

  function publish(next: TableAuthoringSnapshot) {
    if (
      sameTarget(snapshot.target, next.target) &&
      snapshot.editable === next.editable &&
      snapshot.session === next.session
    )
      return;
    snapshot = Object.freeze(next);
    for (const listener of [...listeners]) listener();
  }

  function refresh() {
    if (!mounted || disposed) return;
    const next = editor.read("latest", () => {
      const editable =
        canMutateTable(editor) && (options.isEnabled?.() ?? true);
      let session = snapshot.session;
      if (!editable) session = null;
      if (session !== null) {
        const current = $readTablePropertiesTarget(
          session.target.tableKey,
          session.target.cells.map((cell) => cell.cellKey),
        );
        if (current === null) session = null;
        else if (
          !session.conflict &&
          (!sameTarget(current, session.target) ||
            (session.rows !== null &&
              !$isTableRowPropertiesTargetCurrent(session.rows)))
        )
          session = Object.freeze({ ...session, conflict: true });
      }
      return { target: $getCurrentTablePropertiesTarget(), editable, session };
    });
    publish(next);
  }

  function close(id: number) {
    if (snapshot.session?.id !== id) return;
    publish({ ...snapshot, session: null });
  }

  function commit<P>(
    id: number,
    command: LexicalCommand<P>,
    payload: P,
  ): TableAuthoringResult {
    refresh();
    const session = snapshot.session;
    if (!mounted || disposed || !snapshot.editable || session?.id !== id)
      return "unavailable";
    if (session.conflict) return "conflict";
    let applied = false;
    editor.update(
      () => {
        applied = editor.dispatchCommand(command, payload);
      },
      { discrete: true },
    );
    if (!applied) return "rejected";
    close(id);
    return "applied";
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      if (disposed) throw new Error("Table authoring controller is disposed");
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    mount() {
      if (disposed || mounted)
        throw new Error(
          "Table authoring controller cannot mount twice or after disposal",
        );
      mounted = true;
      let release: (() => void) | undefined;
      try {
        release = registerTableResources(
          () => editor.registerUpdateListener(refresh),
          () => editor.registerEditableListener(refresh),
          () =>
            editor.registerRootListener((root, previous) => {
              if (root !== previous && snapshot.session !== null)
                close(snapshot.session.id);
            }),
        );
        refresh();
      } catch (error) {
        mounted = false;
        release?.();
        throw error;
      }
      let active = true;
      const unmount = () => {
        if (!active) return;
        active = false;
        mounted = false;
        cleanup = null;
        try {
          release?.();
        } finally {
          publish({ target: null, editable: false, session: null });
        }
      };
      cleanup = unmount;
      return unmount;
    },
    open(): number | null {
      refresh();
      if (
        !mounted ||
        disposed ||
        !snapshot.editable ||
        snapshot.target === null
      )
        return null;
      const id = ++nextSession;
      const target = snapshot.target;
      const batch = editor.read("latest", () =>
        $getTableBatchInsertState({
          tableKey: target.tableKey,
          cellKeys: target.cells.map((cell) => cell.cellKey),
        }),
      );
      const rows = editor.read("latest", () => {
        const topology = $resolveTableTopology(target.tableKey);
        if (topology === null || target.cells.length === 0) return null;
        const start = Math.min(...target.cells.map((cell) => cell.row));
        const end = Math.max(
          ...target.cells.map((cell) => cell.row + cell.rowSpan),
        );
        return $readTableRowPropertiesTarget(
          target.tableKey,
          topology.rows.slice(start, end).map((row) => row.getKey()),
        );
      });
      publish({
        ...snapshot,
        session: Object.freeze({ id, target, conflict: false, batch, rows }),
      });
      return id;
    },
    close,
    setRowProperties(
      id: number,
      patch: Partial<TableRowProperties>,
    ): TableAuthoringResult {
      const target = snapshot.session?.rows;
      return target == null
        ? "unavailable"
        : commit(id, SET_TABLE_ROW_PROPERTIES_COMMAND, { target, patch });
    },
    setCellProperties(
      id: number,
      patch: TableAuthoringCellPatch,
    ): TableAuthoringResult {
      const target = snapshot.session?.target;
      return target === undefined
        ? "unavailable"
        : commit(id, SET_TABLE_CELL_PROPERTIES_COMMAND, { target, patch });
    },
    setTableProperties(
      id: number,
      patch: TableAuthoringTablePatch,
    ): TableAuthoringResult {
      const target = snapshot.session?.target;
      return target === undefined
        ? "unavailable"
        : commit(id, SET_TABLE_PROPERTIES_COMMAND, { target, patch });
    },
    insertSequence(
      id: number,
      naming: TableBatchInsertNaming,
      order: TableBatchInsertOrder,
    ): TableAuthoringResult {
      const session = snapshot.session;
      return session === null || session.batch === null
        ? "unavailable"
        : commit(id, BATCH_INSERT_TABLE_CELLS_COMMAND, {
            tableKey: session.target.tableKey,
            cellKeys: session.target.cells.map((cell) => cell.cellKey),
            expectedCells: session.batch.cells,
            naming,
            order,
          });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      try {
        cleanup?.();
      } finally {
        listeners.clear();
      }
    },
  };
}

export type TableAuthoringController = ReturnType<
  typeof createTableAuthoringController
>;
