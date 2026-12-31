// @vitest-environment happy-dom
import { signal } from "@lexical/extension";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getNodeByKey,
  $setSelection,
  configExtension,
} from "lexical";
import {
  $createTableNodeWithDimensions,
  $createTableSelectionFrom,
  $isTableNode,
  $isTableRowNode,
  $isTableCellNode,
} from "@lexical/table";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  attachTestSurface,
  createCanvasContextRecorder,
  createTestEditor,
} from "@soeditor/testing";
import { TableCanvasPluginExtension } from "../canvas/extension.js";
import { TableEditingPluginExtension } from "../editing/extension.js";
import { createTableToolbarController } from "../interaction/toolbar/controller.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
  document.body.replaceChildren();
});

function fixture() {
  const enabled = signal(true);
  let authoringEnabled = true;
  const editor = createTestEditor(
    TableCanvasPluginExtension,
    configExtension(TableEditingPluginExtension, {
      structureEditing: enabled,
    }),
  );
  cleanups.push(() => editor.dispose());
  let tableKey = "";
  const cells: string[] = [];
  const update = (callback: () => void) =>
    editor.update(callback, { discrete: true });
  update(() => {
    const table = $createTableNodeWithDimensions(2, 2, false);
    tableKey = table.getKey();
    for (const [index, row] of table.getChildren().entries()) {
      if (!$isTableRowNode(row)) throw new Error("Expected row");
      for (const [column, cell] of row.getChildren().entries()) {
        if (!$isTableCellNode(cell)) throw new Error("Expected cell");
        cells.push(cell.getKey());
        cell
          .clear()
          .append(
            $createParagraphNode().append(
              $createTextNode(`${index}:${column}`),
            ),
          );
      }
    }
    $getRoot().clear().append(table, $createParagraphNode());
    table.getFirstDescendant()!.selectStart();
  });
  const controller = createTableToolbarController(editor, {
    isAuthoringEnabled: () => authoringEnabled,
  });
  const unmount = controller.mount();
  cleanups.push(() => {
    unmount();
    controller.dispose();
  });
  const select = (first: number, last = first) =>
    update(() => {
      const table = $getNodeByKey(tableKey);
      const start = $getNodeByKey(cells[first]!);
      const end = $getNodeByKey(cells[last]!);
      if (
        !$isTableNode(table) ||
        !$isTableCellNode(start) ||
        !$isTableCellNode(end)
      )
        throw new Error("Expected table and cell nodes");
      if (first === last) start.selectStart();
      else $setSelection($createTableSelectionFrom(table, start, end));
    });
  return {
    editor,
    controller,
    select,
    update,
    tableKey,
    cells,
    unmount,
    restrict() {
      enabled.value = false;
      update(() => $getNodeByKey(tableKey)!.markDirty());
    },
    restrictAuthoring() {
      authoringEnabled = false;
      update(() => $getNodeByKey(tableKey)!.markDirty());
    },
  };
}

describe("Table toolbar receipts and lifecycle", () => {
  it("applies quick cell and table styles through guarded property commands", () => {
    const f = fixture();
    const first = f.controller.getSnapshot()!;
    expect(
      f.controller.applyProperties(first, {
        kind: "cells",
        patch: {
          backgroundColor: "#aabbcc",
          border: { color: "#112233", width: 2 },
        },
      }),
    ).toBe("applied");
    expect(f.controller.getSnapshot()!.target.cells[0]).toMatchObject({
      backgroundColor: "#aabbcc",
      border: { color: "#112233", width: 2 },
    });
    const second = f.controller.getSnapshot()!;
    expect(
      f.controller.applyProperties(second, {
        kind: "table",
        patch: { border: { color: "#334455", width: 3 } },
      }),
    ).toBe("applied");
    expect(f.controller.getSnapshot()!.target.border).toEqual({
      color: "#334455",
      width: 3,
    });
    expect(
      f.controller.applyProperties(second, {
        kind: "cells",
        patch: { backgroundColor: null },
      }),
    ).toBe("unavailable");
    f.restrictAuthoring();
    expect(
      f.controller.applyProperties(f.controller.getSnapshot()!, {
        kind: "table",
        patch: { border: null },
      }),
    ).toBe("rejected");
  });

  it("closes the inspector when the selected cells change instead of editing a new target", () => {
    const f = fixture();
    const id = f.controller.authoring.open()!;
    f.select(1);
    expect(f.controller.authoring.getSnapshot().session).toBeNull();
    expect(
      f.controller.authoring.setTableProperties(id, { rowStriping: true }),
    ).toBe("unavailable");
    expect(f.controller.getSnapshot()!.target.cells[0]!.cellKey).toBe(
      f.cells[1],
    );
  });
  it("shares merge/unmerge commands and preserves cell contents", () => {
    const f = fixture();
    expect(f.controller.getSnapshot()!.actions["merge-cells"].enabled).toBe(
      false,
    );
    f.select(0, 3);
    expect(
      f.controller.execute(f.controller.getSnapshot()!, "merge-cells"),
    ).toBe("applied");
    expect(f.controller.getSnapshot()!.state).toMatchObject({
      selectedCellCount: 1,
      canUnmerge: true,
    });
    expect(
      f.controller.execute(f.controller.getSnapshot()!, "unmerge-cell"),
    ).toBe("applied");
    f.editor.getEditorState().read(() => {
      const table = $getNodeByKey(f.tableKey);
      if (!$isTableNode(table)) throw new Error("Expected table");
      for (const value of ["0:0", "0:1", "1:0", "1:1"])
        expect(table.getTextContent()).toContain(value);
      expect(
        table.getChildren().flatMap((row) => {
          if (!$isTableRowNode(row)) throw new Error("Expected row");
          return row.getChildren();
        }),
      ).toHaveLength(4);
    });
  });

  it("rejects stale selection and revoked permissions without mutating the document", () => {
    const f = fixture();
    const stale = f.controller.getSnapshot()!;
    f.select(1);
    const before = f.editor.getEditorState().toJSON();
    expect(f.controller.execute(stale, "delete-row")).toBe("unavailable");
    expect(f.editor.getEditorState().toJSON()).toEqual(before);
    f.restrict();
    const denied = f.controller.getSnapshot()!;
    expect(denied.actions["insert-column-after"].reason).toBe(
      "当前不允许修改表格结构",
    );
    expect(f.controller.execute(denied, "insert-column-after")).toBe(
      "rejected",
    );
    f.editor.setEditable(false);
    expect(f.controller.getSnapshot()).toBeNull();
    expect(f.controller.execute(denied, "delete-table")).toBe("unavailable");
  });

  it("closes authoring sessions on permission revocation and releases subscriptions on remount", () => {
    const f = fixture();
    expect(f.controller.authoring.open()).not.toBeNull();
    f.restrictAuthoring();
    expect(f.controller.authoring.getSnapshot().session).toBeNull();
    expect(f.controller.getSnapshot()!.canAuthor).toBe(false);
    f.controller.close();
    expect(f.controller.getSnapshot()).toBeNull();
    f.controller.reopen();
    expect(f.controller.getSnapshot()).not.toBeNull();
    expect(() => f.controller.mount()).toThrow(/mount twice/);
    f.unmount();
    const release = f.controller.mount();
    f.unmount();
    expect(f.controller.getSnapshot()).not.toBeNull();
    release();
    expect(f.controller.getSnapshot()).toBeNull();
    f.controller.dispose();
    expect(() => f.controller.mount()).toThrow(/disposal/);
  });

  it("keeps stable snapshots for unrelated updates and suspends during composition", () => {
    const f = fixture();
    const before = f.controller.getSnapshot();
    const publish = vi.fn();
    const unsubscribe = f.controller.subscribe(publish);
    f.update(() => $getRoot().getLastChild()!.markDirty());
    expect(f.controller.getSnapshot()).toBe(before);
    expect(publish).not.toHaveBeenCalled();
    const composing = vi.spyOn(f.editor, "isComposing").mockReturnValue(true);
    expect(f.controller.execute(before!, "insert-row-after")).toBe(
      "unavailable",
    );
    expect(f.controller.getSnapshot()).toBeNull();
    composing.mockRestore();
    unsubscribe();
  });

  it("suspends during Canvas surface-draft composition and reopens across Canvas Surface remounts", async () => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext");
    getContext.mockImplementation(
      (() => createCanvasContextRecorder().context) as never,
    );
    cleanups.push(() => getContext.mockRestore());

    const f = fixture();
    expect(f.controller.getSnapshot()).not.toBeNull();
    f.controller.close();
    expect(f.controller.getSnapshot()).toBeNull();

    const container = document.createElement("div");
    Object.defineProperty(container, "clientWidth", { value: 320 });
    Object.defineProperty(container, "clientHeight", { value: 240 });
    document.body.append(container);

    // Mounting a real Canvas Surface (where rootElement stays null) resets dismissedTarget.
    const surface = attachTestSurface(f.editor, { mode: "canvas", container });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    expect(f.controller.getSnapshot()).not.toBeNull();

    // Active Canvas surface-draft composition suspends table toolbar & mutations.
    const ime = container.querySelector("textarea")!;
    ime.dispatchEvent(new CompositionEvent("compositionstart", { data: "" }));
    ime.dispatchEvent(new CompositionEvent("compositionupdate", { data: "n" }));
    expect(f.controller.getSnapshot()).toBeNull();
    ime.dispatchEvent(new CompositionEvent("compositionend", { data: "" }));
    expect(f.controller.getSnapshot()).not.toBeNull();
  });
});
