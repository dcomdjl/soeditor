// @vitest-environment happy-dom

import { signal } from "@lexical/extension";
import { $generateNodesFromDOMViaExtension } from "@lexical/html";
import {
  $createTableNodeWithDimensions,
  $isTableNode,
  $isTableCellNode,
  $isTableRowNode,
} from "@lexical/table";
import { attachDomSurface } from "@soeditor/surface-dom";
import { createTestEditor } from "@soeditor/testing";
import {
  $getNodeByKey,
  $getRoot,
  $createTextNode,
  $createParagraphNode,
  configExtension,
  SELECTION_CHANGE_COMMAND,
  COMMAND_PRIORITY_EDITOR,
} from "lexical";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TableExtension } from "../extension.js";
import {
  $getTableRowProperties,
  $setTableRowProperties,
} from "../document/row-properties.js";
import { DEFAULT_TABLE_VISUAL_THEME } from "../presentation/visual-theme.js";
import {
  $getTableBorder,
  $getTableCellBorder,
  $setTableBorder,
  $setTableCellBorder,
} from "../document/border-style.js";
import {
  exportTableBorder,
  exportTableCellBorder,
} from "../presentation/dom/border-interop.js";

const SHOW_HIDDEN = "data-soeditor-table-show-hidden-rows";
const HIDDEN_COLOR = "--soeditor-table-hidden-row-color";
const ALL_HIDDEN = "data-soeditor-table-all-rows-hidden";
const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function fixture() {
  const shown = signal(true);
  const editor = createTestEditor(
    configExtension(TableExtension, {
      showHiddenRows: shown,
    }),
  );
  cleanups.push(() => editor.dispose());
  let tableKey = "";
  let rowKeys: string[] = [];
  editor.update(
    () => {
      const table = $createTableNodeWithDimensions(2, 1, false);
      tableKey = table.getKey();
      rowKeys = table.getChildren().map((row) => row.getKey());
      $getRoot().clear().append(table);
    },
    { discrete: true },
  );
  const setRow = (index: number, visible: boolean, name = "") =>
    editor.update(
      () => {
        const row = $getNodeByKey(rowKeys[index]!);
        if (!$isTableRowNode(row)) throw new Error("Expected row");
        $setTableRowProperties(row, { name, visible });
      },
      { discrete: true },
    );
  const setMode = (value: boolean) => {
    shown.value = value;
    editor.update(() => $getNodeByKey(tableKey)!.markDirty(), {
      discrete: true,
    });
  };
  const mount = async (root = document.createElement("div")) => {
    document.body.append(root);
    const surface = attachDomSurface(editor, { mode: "dom", root });
    const close = async () => {
      surface.dispose();
      await surface.closed;
      await nextTask();
    };
    cleanups.push(close);
    await surface.ready;
    return { root, surface, close };
  };
  return { editor, tableKey, rowKeys, setRow, setMode, mount };
}

describe("Table row DOM presentation and extension HTML import", () => {
  it("reconciles row attributes and all-hidden markers across updates, modes, and Surface remounts", async () => {
    const f = fixture();
    const first = await f.mount();
    const row = () => f.editor.getElementByKey(f.rowKeys[0]!)!;
    const table = () => f.editor.getElementByKey(f.tableKey)!;
    expect(first.root.hasAttribute(SHOW_HIDDEN)).toBe(true);
    expect(row().getAttribute("data-soeditor-table-row-visible")).toBe("true");
    expect(table().hasAttribute(ALL_HIDDEN)).toBe(false);
    f.setRow(0, false, "named-row");
    expect(row().getAttribute("data-soeditor-table-row-name")).toBe(
      "named-row",
    );
    expect(row().getAttribute("data-soeditor-table-row-visible")).toBe("false");
    expect(table().hasAttribute(ALL_HIDDEN)).toBe(false);
    f.setRow(1, false);
    expect(table().hasAttribute(ALL_HIDDEN)).toBe(true);
    const saved = JSON.stringify(f.editor.getEditorState().toJSON());
    f.setMode(false);
    expect(first.root.hasAttribute(SHOW_HIDDEN)).toBe(false);
    expect(JSON.stringify(f.editor.getEditorState().toJSON())).toBe(saved);
    await first.close();
    const second = await f.mount();
    expect(second.root.hasAttribute(SHOW_HIDDEN)).toBe(false);
    expect(table().hasAttribute(ALL_HIDDEN)).toBe(true);
    expect(row().getAttribute("data-soeditor-table-row-name")).toBe(
      "named-row",
    );
    f.setRow(1, true);
    expect(table().hasAttribute(ALL_HIDDEN)).toBe(false);
    f.setMode(true);
    expect(second.root.hasAttribute(SHOW_HIDDEN)).toBe(true);
  });

  it("publishes the hidden-row recipe as root variables and clears the mode flag on detach", async () => {
    const f = fixture();
    const mounted = await f.mount();
    expect(mounted.root.style.getPropertyValue(HIDDEN_COLOR)).toBe(
      DEFAULT_TABLE_VISUAL_THEME.hiddenRow,
    );
    expect(mounted.root.hasAttribute(SHOW_HIDDEN)).toBe(true);
    f.setMode(false);
    expect(mounted.root.hasAttribute(SHOW_HIDDEN)).toBe(false);
    f.setMode(true);
    await mounted.close();
    expect(mounted.root.hasAttribute(SHOW_HIDDEN)).toBe(false);
    expect(mounted.root.style.getPropertyValue(HIDDEN_COLOR)).toBe("");
  });

  it("disconnects pending table observation synchronously before detaching and remounting", async () => {
    const observe = vi.spyOn(MutationObserver.prototype, "observe");
    const f = fixture();
    const first = await f.mount();
    const tableElement = first.root.querySelector("table")!;
    const index = observe.mock.calls.findIndex(
      ([target]) => target === tableElement,
    );
    expect(index).toBeGreaterThanOrEqual(0);
    const tableObserver = observe.mock.instances[index]! as MutationObserver;
    const disconnect = vi.spyOn(tableObserver, "disconnect");
    // Queue real TR attribute records, then detach synchronously without a
    // MutationObserver checkpoint. The owning cleanup must discard the queue.
    f.setRow(0, false, "pending-row");
    first.surface.dispose();
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(tableObserver.takeRecords()).toHaveLength(0);
    await first.surface.closed;
    const second = await f.mount();
    const secondElement = second.root.querySelector("table")!;
    const secondIndex = observe.mock.calls.findIndex(
      ([target]) => target === secondElement,
    );
    expect(secondIndex).toBeGreaterThanOrEqual(0);
    const nextObserver = observe.mock.instances[
      secondIndex
    ]! as MutationObserver;
    expect(nextObserver).not.toBe(tableObserver);
    const nextDisconnect = vi.spyOn(nextObserver, "disconnect");
    f.setRow(1, false);
    second.surface.dispose();
    expect(nextDisconnect).toHaveBeenCalledTimes(1);
    expect(nextObserver.takeRecords()).toHaveLength(0);
    await second.surface.closed;
    // Observe queued callbacks after release; this is not a pre-detach delay.
    await nextTask();
    expect(disconnect).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });

  it("does not run DOM table selection handling after root detach and keeps command propagation", async () => {
    const f = fixture();
    const mounted = await f.mount();
    f.editor.update(
      () => {
        const row = $getNodeByKey(f.rowKeys[0]!);
        if (!$isTableRowNode(row)) throw new Error("Expected row");
        row.getFirstChildOrThrow().selectStart();
      },
      { discrete: true },
    );
    mounted.surface.dispose();
    expect(f.editor.getRootElement()).toBeNull();
    const nextHandler = vi.fn(() => false);
    const unregister = f.editor.registerCommand(
      SELECTION_CHANGE_COMMAND,
      nextHandler,
      COMMAND_PRIORITY_EDITOR,
    );
    try {
      expect(() =>
        f.editor.dispatchCommand(SELECTION_CHANGE_COMMAND, undefined),
      ).not.toThrow();
      expect(nextHandler).toHaveBeenCalledTimes(1);
    } finally {
      unregister();
    }
    await mounted.surface.closed;
  });

  it("imports current row attributes through DOMImportExtension and persists them in JSON", () => {
    const f = fixture();
    const html = new DOMParser().parseFromString(
      '<table><tbody><tr data-soeditor-table-row-name="imported-row" data-soeditor-table-row-visible="false"><td><p>Retained content</p></td></tr></tbody></table>',
      "text/html",
    );
    f.editor.update(
      () => {
        const nodes = $generateNodesFromDOMViaExtension(html);
        $getRoot()
          .clear()
          .append(...nodes);
      },
      { discrete: true },
    );
    f.editor.read(() => {
      const table = $getRoot().getFirstChild();
      if (!$isTableNode(table)) throw new Error("Expected imported table");
      const row = table.getFirstChild();
      if (!$isTableRowNode(row)) throw new Error("Expected imported row");
      expect($getTableRowProperties(row)).toEqual({
        name: "imported-row",
        visible: false,
      });
      expect(row.getTextContent()).toBe("Retained content");
      expect(row.exportJSON()).toMatchObject({
        $: {
          soeditorTableRowProperties: { name: "imported-row", visible: false },
        },
      });
    });
  });

  it("round-trips table and cell borders through current HTML attributes", () => {
    const f = fixture();
    f.editor.update(
      () => {
        const table = $createTableNodeWithDimensions(1, 2, false);
        $setTableBorder(table, { color: "#112233", width: 2 });
        const row = table.getFirstChild();
        const cell = $isTableRowNode(row) ? row.getFirstChild() : null;
        if (!$isTableCellNode(cell)) throw new Error("Expected cell");
        $setTableCellBorder(cell, { color: "#abcdef", width: 3 });
        cell
          .clear()
          .append($createParagraphNode().append($createTextNode("value")));
        $getRoot().clear().append(table);
      },
      { discrete: true },
    );
    const tableElement = document.createElement("table");
    const cellElement = document.createElement("td");
    f.editor.read(() => {
      const table = $getRoot().getFirstChild();
      if (!$isTableNode(table)) throw new Error("Expected table");
      const row = table.getFirstChild();
      const cell = $isTableRowNode(row) ? row.getFirstChild() : null;
      if (!$isTableCellNode(cell)) throw new Error("Expected cell");
      exportTableBorder(table, tableElement);
      exportTableCellBorder(cell, cellElement);
    });
    expect(tableElement.getAttribute("data-soeditor-table-border-color")).toBe(
      "#112233",
    );
    expect(cellElement.getAttribute("data-soeditor-table-border-width")).toBe(
      "3",
    );
    cellElement.textContent = "value";
    tableElement.innerHTML = `<tbody><tr>${cellElement.outerHTML}<td>other</td></tr></tbody>`;
    const parsedDocument = new DOMParser().parseFromString(
      tableElement.outerHTML,
      "text/html",
    );
    f.editor.update(
      () =>
        $getRoot()
          .clear()
          .append(...$generateNodesFromDOMViaExtension(parsedDocument)),
      { discrete: true },
    );
    f.editor.getEditorState().read(() => {
      const table = $getRoot().getFirstChild();
      if (!$isTableNode(table)) throw new Error("Expected table");
      const row = table.getFirstChild();
      const cell = $isTableRowNode(row) ? row.getFirstChild() : null;
      if (!$isTableCellNode(cell)) throw new Error("Expected cell");
      expect($getTableBorder(table)).toEqual({ color: "#112233", width: 2 });
      expect($getTableCellBorder(cell)).toEqual({ color: "#abcdef", width: 3 });
    });
  });

  it("rejects incomplete border HTML without changing the editor", () => {
    const f = fixture();
    const before = f.editor.getEditorState().toJSON();
    const html = new DOMParser().parseFromString(
      '<table data-soeditor-table-border-color="#112233"><tr><td>Invalid</td></tr></table>',
      "text/html",
    );
    expect(() =>
      f.editor.update(
        () =>
          $getRoot()
            .clear()
            .append(...$generateNodesFromDOMViaExtension(html)),
        { discrete: true },
      ),
    ).toThrow("requires color and width together");
    expect(f.editor.getEditorState().toJSON()).toEqual(before);
  });

  it.each(["0", "False", "hidden"])(
    "rejects invalid HTML visibility %s in the extension import pipeline",
    (visible) => {
      const f = fixture();
      const before = JSON.stringify(f.editor.getEditorState().toJSON());
      const html = new DOMParser().parseFromString(
        `<table><tr data-soeditor-table-row-visible="${visible}"><td>Invalid</td></tr></table>`,
        "text/html",
      );
      expect(() =>
        f.editor.update(
          () => {
            $getRoot()
              .clear()
              .append(...$generateNodesFromDOMViaExtension(html));
          },
          { discrete: true },
        ),
      ).toThrow("Invalid table row visibility attribute");
      expect(JSON.stringify(f.editor.getEditorState().toJSON())).toBe(before);
    },
  );
});

async function nextTask(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}
