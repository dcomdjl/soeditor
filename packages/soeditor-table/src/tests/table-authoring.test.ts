// @vitest-environment happy-dom

import {
  $createTableNodeWithDimensions,
  $isTableCellNode,
  $isTableNode,
  $isTableRowNode,
} from "@lexical/table";
import { createTestEditor } from "@soeditor/testing";
import {
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $setCompositionKey,
  isCurrentlyReadOnlyMode,
} from "lexical";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  $getCurrentTablePropertiesTarget,
  SET_TABLE_PROPERTIES_COMMAND,
} from "../editing/properties.js";
import { createTableAuthoringController } from "../interaction/authoring/controller.js";
import { TableEditingPluginExtension } from "../plugins/editing/index.js";
import { mountTableAuthoringDom } from "../ui/dom/authoring.js";

describe("Table authoring sessions and optional DOM view", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    cleanups
      .splice(0)
      .reverse()
      .forEach((cleanup) => cleanup());
    vi.restoreAllMocks();
  });

  function fixture() {
    const editor = createTestEditor(TableEditingPluginExtension);
    cleanups.push(() => editor.dispose());
    const cells: string[] = [];
    let tableKey = "";
    let textKey = "";
    editor.update(
      () => {
        const table = $createTableNodeWithDimensions(1, 2, false);
        tableKey = table.getKey();
        const row = table.getFirstChild();
        if (!$isTableRowNode(row)) throw new Error("Expected row");
        for (const cell of row.getChildren()) {
          if (!$isTableCellNode(cell)) throw new Error("Expected cell");
          cells.push(cell.getKey());
          const text = $createTextNode(`value ${cells.length}`);
          textKey = text.getKey();
          cell.clear().append($createParagraphNode().append(text));
        }
        $getRoot().clear().append(table);
        table.getFirstDescendant()?.selectStart();
      },
      { discrete: true },
    );
    const controller = createTableAuthoringController(editor);
    cleanups.push(() => controller.dispose());
    const select = (index: number) =>
      editor.update(
        () => {
          const cell = $getNodeByKey(cells[index]!);
          if (!$isTableCellNode(cell)) throw new Error("Expected cell");
          cell.selectStart();
        },
        { discrete: true },
      );
    const mountView = () => {
      const container = document.createElement("div");
      document.body.append(container);
      cleanups.push(() => container.remove());
      const cleanup = mountTableAuthoringDom(editor, controller, { container });
      cleanups.push(cleanup);
      return { container, cleanup };
    };
    const readCell = (index: number) =>
      editor.getEditorState().read(() => {
        const cell = $getNodeByKey(cells[index]!);
        if (!$isTableCellNode(cell)) throw new Error("Expected cell");
        return {
          background: cell.getBackgroundColor(),
          text: cell.getTextContent(),
        };
      });
    return {
      editor,
      controller,
      tableKey,
      cells,
      textKey,
      select,
      mountView,
      readCell,
    };
  }

  it("pins the property target while the current selection moves", () => {
    const f = fixture();
    f.controller.mount();
    const id = f.controller.open()!;
    const session = f.controller.getSnapshot().session;
    f.select(1);
    expect(f.controller.getSnapshot().session).toBe(session);
    expect(f.controller.getSnapshot().target?.cells[0]?.cellKey).toBe(
      f.cells[1],
    );
    expect(
      f.controller.setCellProperties(id, { backgroundColor: "#ff0000" }),
    ).toBe("applied");
    expect(f.readCell(0).background).toBe("#ff0000");
    expect(f.readCell(1).background).toBeNull();
    expect(f.controller.getSnapshot().session).toBeNull();
  });

  it("preserves snapshot references and notifications for semantically unchanged updates", () => {
    const f = fixture();
    const listener = vi.fn(isCurrentlyReadOnlyMode);
    f.controller.subscribe(listener);
    f.controller.mount();
    expect(listener).toHaveReturnedWith(false);
    f.controller.open();
    expect(listener).not.toHaveReturnedWith(true);
    const snapshot = f.controller.getSnapshot();
    const calls = listener.mock.calls.length;
    f.editor.update(
      () => {
        const cell = $getNodeByKey(f.cells[0]!);
        if (!$isTableCellNode(cell)) throw new Error("Expected cell");
        cell.getFirstChildOrThrow().markDirty();
      },
      { discrete: true },
    );
    expect(f.controller.getSnapshot()).toBe(snapshot);
    expect(listener).toHaveBeenCalledTimes(calls);
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.session)).toBe(true);
  });

  it("marks changed properties as conflicts and refuses to overwrite them", () => {
    const f = fixture();
    f.controller.mount();
    const id = f.controller.open()!;
    f.editor.update(
      () => {
        const cell = $getNodeByKey(f.cells[0]!);
        if (!$isTableCellNode(cell)) throw new Error("Expected cell");
        cell.setBackgroundColor("#00ff00");
      },
      { discrete: true },
    );
    expect(f.controller.getSnapshot().session?.conflict).toBe(true);
    expect(
      f.controller.setCellProperties(id, { backgroundColor: "#ff0000" }),
    ).toBe("conflict");
    expect(f.readCell(0).background).toBe("#00ff00");
    f.controller.close(id);
    expect(
      f.controller.setCellProperties(f.controller.open()!, {
        backgroundColor: "#ff0000",
      }),
    ).toBe("applied");
  });

  it("closes a deleted target and ignores stale actions or closes from older sessions", () => {
    const f = fixture();
    f.controller.mount();
    const old = f.controller.open()!;
    const latest = f.controller.open()!;
    f.controller.close(old);
    expect(f.controller.getSnapshot().session?.id).toBe(latest);
    expect(f.controller.setTableProperties(old, { rowStriping: true })).toBe(
      "unavailable",
    );
    expect(f.controller.getSnapshot().session?.id).toBe(latest);
    f.editor.update(
      () => {
        $getNodeByKey(f.tableKey)?.remove();
        $getRoot().append($createParagraphNode()).selectStart();
      },
      { discrete: true },
    );
    expect(f.controller.getSnapshot().session).toBeNull();
    expect(f.controller.setTableProperties(latest, { rowStriping: true })).toBe(
      "unavailable",
    );
  });

  it("invalidates readonly and composition sessions at the command boundary", () => {
    const f = fixture();
    f.controller.mount();
    const id = f.controller.open()!;
    f.editor.setEditable(false);
    expect(f.controller.getSnapshot().session).toBeNull();
    expect(f.controller.open()).toBeNull();
    expect(f.controller.setTableProperties(id, { rowStriping: true })).toBe(
      "unavailable",
    );
    f.editor.setEditable(true);
    const composingSession = f.controller.open()!;
    f.editor.update(
      () => {
        $setCompositionKey(f.textKey);
      },
      { discrete: true },
    );
    expect(
      f.controller.setTableProperties(composingSession, { rowStriping: true }),
    ).toBe("unavailable");
    expect(f.controller.getSnapshot().session).toBeNull();
    f.editor.update(
      () => {
        $setCompositionKey(null);
      },
      { discrete: true },
    );
    expect(f.controller.open()).not.toBeNull();
  });

  it("supports remount, makes old cleanup inert and permanently rejects disposal", () => {
    const f = fixture();
    expect(f.controller.open()).toBeNull();
    const firstCleanup = f.controller.mount();
    expect(() => f.controller.mount()).toThrow();
    f.controller.open();
    firstCleanup();
    expect(f.controller.getSnapshot()).toEqual({
      target: null,
      editable: false,
      session: null,
    });
    f.controller.mount();
    const id = f.controller.open()!;
    firstCleanup();
    expect(f.controller.getSnapshot().session?.id).toBe(id);
    expect(f.controller.setTableProperties(id, { rowStriping: true })).toBe(
      "applied",
    );
    f.controller.dispose();
    f.controller.dispose();
    expect(f.controller.open()).toBeNull();
    expect(() => f.controller.mount()).toThrow();
    expect(() => f.controller.subscribe(() => {})).toThrow();
  });

  it("rolls back partial controller registration and permits a subsequent mount", () => {
    const f = fixture();
    const registerUpdate = f.editor.registerUpdateListener.bind(f.editor);
    const release = vi.fn();
    vi.spyOn(f.editor, "registerUpdateListener").mockImplementation(
      (listener) => {
        const cleanup = registerUpdate(listener);
        return () => {
          release();
          cleanup();
        };
      },
    );
    const fail = vi
      .spyOn(f.editor, "registerEditableListener")
      .mockImplementation(() => {
        throw new Error("listener acquisition failed");
      });
    expect(() => f.controller.mount()).toThrow("listener acquisition failed");
    expect(release).toHaveBeenCalledOnce();
    fail.mockRestore();
    expect(f.controller.mount()).toBeTypeOf("function");
    expect(f.controller.open()).not.toBeNull();
  });

  it("keeps commands and controller usable after closing or unmounting the default view", () => {
    const f = fixture();
    f.controller.mount();
    const first = f.mountView();
    const trigger = first.container.querySelector("button")!;
    trigger.click();
    expect(f.controller.getSnapshot().session).not.toBeNull();
    first.container
      .querySelector("section")!
      .dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    expect(f.controller.getSnapshot().session).toBeNull();
    expect(document.activeElement).toBe(trigger);
    first.cleanup();
    expect(first.container.children).toHaveLength(0);
    const second = f.mountView();
    const id = f.controller.open()!;
    first.cleanup();
    expect(second.container.children).toHaveLength(1);
    expect(f.controller.getSnapshot().session?.id).toBe(id);
    second.cleanup();
    expect(f.controller.getSnapshot().session).toBeNull();
    let applied = false;
    f.editor.update(
      () => {
        const target = $getCurrentTablePropertiesTarget();
        if (target === null) throw new Error("Expected current target");
        applied = f.editor.dispatchCommand(SET_TABLE_PROPERTIES_COMMAND, {
          target,
          patch: { rowStriping: true },
        });
      },
      { discrete: true },
    );
    expect(applied).toBe(true);
    expect(f.controller.getSnapshot().target?.rowStriping).toBe(true);
  });

  it("displays conflicts without overwriting the current UI draft", () => {
    const f = fixture();
    f.controller.mount();
    const { container } = f.mountView();
    container.querySelector("button")!.click();
    const input = container.querySelector<HTMLInputElement>(
      '[aria-label="单元格背景色"]',
    )!;
    input.value = "#ff0000";
    f.editor.update(
      () => {
        const table = $getNodeByKey(f.tableKey);
        if (!$isTableNode(table)) throw new Error("Expected table");
        table.setRowStriping(true);
      },
      { discrete: true },
    );
    expect(input.value).toBe("#ff0000");
    expect(input.disabled).toBe(true);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "已变化",
    );
  });

  it("uses the color picker to save a selected cell background", () => {
    const f = fixture();
    f.controller.mount();
    const { container } = f.mountView();
    container.querySelector("button")!.click();
    const picker = container.querySelector<HTMLInputElement>(
      '[aria-label="选择单元格背景色"]',
    )!;
    picker.value = "#aabbcc";
    picker.dispatchEvent(new Event("input", { bubbles: true }));
    expect(
      container.querySelector<HTMLInputElement>('[aria-label="单元格背景色"]')
        ?.value,
    ).toBe("#aabbcc");
    [...container.querySelectorAll("button")]
      .find((button) => button.textContent === "保存单元格属性")!
      .click();
    expect(f.controller.getSnapshot().target?.cells[0]?.backgroundColor).toBe(
      "#aabbcc",
    );
  });

  it("isolates controllers and views between editors", () => {
    const first = fixture();
    const second = fixture();
    first.controller.mount();
    second.controller.mount();
    const a = first.mountView();
    const b = second.mountView();
    a.container.querySelector("button")!.click();
    b.container.querySelector("button")!.click();
    const secondSnapshot = second.controller.getSnapshot();
    first.editor.setEditable(false);
    a.cleanup();
    expect(second.controller.getSnapshot()).toBe(secondSnapshot);
    expect(
      b.container.querySelector<HTMLDivElement>(
        ".soeditor-table-authoring-panel",
      )?.hidden,
    ).toBe(false);
    expect(
      second.controller.setCellProperties(secondSnapshot.session!.id, {
        backgroundColor: "#ff0000",
      }),
    ).toBe("applied");
    expect(first.readCell(0).background).toBeNull();
    expect(second.readCell(0).background).toBe("#ff0000");
  });

  it("ignores events from a released view after a replacement view mounts", () => {
    const f = fixture();
    f.controller.mount();
    const first = f.mountView();
    const oldTrigger = first.container.querySelector("button")!;
    oldTrigger.click();
    const oldButtons = [...first.container.querySelectorAll("button")];
    first.cleanup();
    const second = f.mountView();
    second.container.querySelector("button")!.click();
    const snapshot = f.controller.getSnapshot();
    oldTrigger.click();
    for (const button of oldButtons) button.click();
    expect(f.controller.getSnapshot()).toBe(snapshot);
  });

  it("rejects duplicate view mounts and rolls back view registration failure", () => {
    const f = fixture();
    f.controller.mount();
    const { container, cleanup } = f.mountView();
    expect(() =>
      mountTableAuthoringDom(f.editor, f.controller, { container }),
    ).toThrow("already mounted");
    expect(container.children).toHaveLength(1);
    cleanup();
    const subscribe = vi
      .spyOn(f.controller, "subscribe")
      .mockImplementation(() => {
        throw new Error("view subscription failed");
      });
    expect(() =>
      mountTableAuthoringDom(f.editor, f.controller, { container }),
    ).toThrow("view subscription failed");
    expect(container.children).toHaveLength(0);
    subscribe.mockRestore();
    const finalCleanup = mountTableAuthoringDom(f.editor, f.controller, {
      container,
    });
    cleanups.push(finalCleanup);
    expect(container.children).toHaveLength(1);
  });
});
