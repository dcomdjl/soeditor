import { mountTableResizeDom } from "../ui/dom/index.js";
// @vitest-environment happy-dom

import {
  $createTableNodeWithDimensions,
  $isTableCellNode,
  $isTableNode,
  $isTableRowNode,
} from "@lexical/table";
import {
  configExtension,
  getExtensionDependencyFromEditor,
  signal,
  type ReadonlySignal,
} from "@lexical/extension";
import {
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $isElementNode,
  $isTextNode,
  $setCompositionKey,
  COMMAND_PRIORITY_CRITICAL,
  type LexicalEditor,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";

import { attachTestSurface, createTestEditor } from "@soeditor/testing";
import { attachDomSurface } from "@soeditor/surface-dom";

import { compileTableResizeForCanvas } from "../canvas/compile-resize.js";
import {
  SET_TABLE_COLUMN_WIDTHS_COMMAND,
  SET_TABLE_ROW_HEIGHT_COMMAND,
} from "../interaction/resize/commands.js";
import { SOEDITOR_TABLE_RESIZE_DOM_CLASS_NAMES } from "../interaction/resize/dom-view.js";
import { TableResizePluginExtension } from "../plugins/resize/index.js";
import { $setTableRowProperties } from "../document/row-properties.js";
import { TableExtension } from "../extension.js";

interface ResizeFixture {
  readonly editor: LexicalEditor & { dispose(): void };
  readonly root: HTMLDivElement;
  readonly tableKey: string;
  readonly rowKeys: readonly string[];
  readonly textKeys: readonly string[];
  readonly dispose: () => void;
}

describe("@soeditor/table DOM resize", () => {
  const cleanups: Array<() => void> = [];

  afterEach(async () => {
    await (
      window as unknown as {
        readonly happyDOM: { waitUntilComplete(): Promise<void> };
      }
    ).happyDOM.waitUntilComplete();
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  it("measures visible row tracks and commits resize to their original logical row", async () => {
    const fixture = await createResizeFixture(3, 2);
    cleanups.push(fixture.dispose);
    fixture.editor.update(
      () => {
        const hidden = $getNodeByKey(fixture.rowKeys[1]!);
        if (!$isTableRowNode(hidden)) throw new Error("Expected row");
        $setTableRowProperties(hidden, { name: "", visible: false });
      },
      { discrete: true },
    );
    const table = requireTableElement(fixture.root);
    installTableGeometry(table, {
      left: 100,
      top: 100,
      columnWidths: [120, 120],
      rowHeights: [40, 0, 55],
    });
    activateResize(table.rows[2]!.cells[0]!);
    const portal = requireResizePortal();
    expect(portal.querySelectorAll('[data-resize-axis="row"]')).toHaveLength(2);
    const handle = requireHandle(portal, "row", 1);
    expect(handle.style.top).toBe("192px");
    drag(handle, { x: 200, y: 195 }, { x: 200, y: 220 }, 112);
    flushEditor(fixture.editor);
    expect(readTableState(fixture.editor, fixture.tableKey).rowHeights).toEqual(
      [undefined, undefined, 80],
    );
  });

  it("uses the shared hit/guide recipe and commits all column widths once on pointerup", async () => {
    const fixture = await createResizeFixture();
    cleanups.push(fixture.dispose);
    const table = requireTableElement(fixture.root);
    installTableGeometry(table, {
      left: 100,
      top: 100,
      columnWidths: [120, 120],
      rowHeights: [40, 40],
    });
    const commits: unknown[] = [];
    cleanups.push(
      fixture.editor.registerCommand(
        SET_TABLE_COLUMN_WIDTHS_COMMAND,
        (payload) => {
          commits.push(payload);
          return false;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
    );
    const resizePlan = getExtensionDependencyFromEditor(
      fixture.editor,
      TableResizePluginExtension,
    ).output;
    const canvasResize = compileTableResizeForCanvas(resizePlan);
    expect(canvasResize.columns).toEqual({ minimumSize: 40 });
    expect(canvasResize.columns).not.toBe(resizePlan.columns);
    expect(canvasResize.rows).toBe(resizePlan.rows);
    expect(canvasResize.handleSize).toBe(resizePlan.handleSize);
    expect(resizePlan.columns.materializedMinimumSize).toBe(24);
    expect(Object.isFrozen(resizePlan)).toBe(true);
    expect(Object.isFrozen(resizePlan.guide)).toBe(true);

    activateResize(table.rows[0]!.cells[0]!);
    const portal = requireResizePortal();
    const columnHandle = requireHandle(portal, "column", 0);
    const rowHandle = requireHandle(portal, "row", 0);
    expect(columnHandle.style.left).toBe("217px");
    expect(columnHandle.style.top).toBe("100px");
    expect(columnHandle.style.width).toBe("6px");
    expect(columnHandle.style.height).toBe("80px");
    expect(rowHandle.style.left).toBe("100px");
    expect(rowHandle.style.top).toBe("137px");
    expect(rowHandle.style.width).toBe("240px");
    expect(rowHandle.style.height).toBe("6px");
    expect(
      portal.style.getPropertyValue("--soeditor-table-resize-guide-color"),
    ).toBe("#2563eb");

    const before = documentJson(fixture.editor);
    pointer(columnHandle, "pointerdown", { x: 220, y: 120 }, 1);
    pointer(document, "pointermove", { x: 250, y: 120 }, 1);

    expect(documentJson(fixture.editor)).toBe(before);
    expect(readTableState(fixture.editor, fixture.tableKey).columnWidths).toBe(
      undefined,
    );
    expect(commits).toEqual([]);
    const guide = requireGuide(portal);
    expect(guide.hidden).toBe(false);
    expect(guide.style.left).toBe("249px");
    expect(guide.style.top).toBe("100px");
    expect(guide.style.width).toBe("2px");
    expect(guide.style.height).toBe("80px");

    pointer(document, "pointerup", { x: 250, y: 120 }, 1);
    flushEditor(fixture.editor);
    expect(
      readTableState(fixture.editor, fixture.tableKey).columnWidths,
    ).toEqual([150, 120]);
    expect(commits).toEqual([
      {
        tableKey: fixture.tableKey,
        widths: [150, 120],
        resizedColumnIndex: 0,
      },
    ]);
    expect(guide.hidden).toBe(true);
  });

  it.each([false, true])(
    "a queued geometry sync during drag revalidates changed=%s",
    async (changed) => {
      const fixture = await createResizeFixture();
      cleanups.push(fixture.dispose);
      const table = requireTableElement(fixture.root);
      const box = {
        left: 100,
        top: 100,
        columnWidths: [120, 120],
        rowHeights: [40, 40],
      };
      installTableGeometry(table, box);
      activateResize(table.rows[0]!.cells[0]!);
      const handle = requireHandle(requireResizePortal(), "column", 0);
      // Queue a sync before capture. Its callback runs during the gesture.
      window.dispatchEvent(new Event("resize"));
      pointer(handle, "pointerdown", { x: 220, y: 120 }, 12);
      if (changed) installTableGeometry(table, { ...box, left: 130 });
      await new Promise<void>((resolve) =>
        window.requestAnimationFrame(() => resolve()),
      );
      pointer(document, "pointermove", { x: 245, y: 120 }, 12);
      pointer(document, "pointerup", { x: 245, y: 120 }, 12);
      flushEditor(fixture.editor);
      expect(
        readTableState(fixture.editor, fixture.tableKey).columnWidths,
      ).toEqual(changed ? undefined : [145, 120]);
    },
  );

  it("dynamically hides DOM resize affordances and rejects commits while disabled", async () => {
    const enabled = signal(false);
    const fixture = await createResizeFixture(2, 2, enabled);
    cleanups.push(fixture.dispose);
    const table = requireTableElement(fixture.root);
    installTableGeometry(table, {
      left: 100,
      top: 100,
      columnWidths: [120, 120],
      rowHeights: [40, 40],
    });

    activateResize(table.rows[0]!.cells[0]!);
    expect(document.body.querySelector(resizePortalSelector())).toBeNull();
    expect(
      fixture.editor.dispatchCommand(SET_TABLE_COLUMN_WIDTHS_COMMAND, {
        tableKey: fixture.tableKey,
        widths: [140, 120],
        resizedColumnIndex: 0,
      }),
    ).toBe(false);
    expect(readTableState(fixture.editor, fixture.tableKey).columnWidths).toBe(
      undefined,
    );

    enabled.value = true;
    fixture.editor.update(
      () => {
        const node = $getNodeByKey(fixture.tableKey);
        if (!$isTableNode(node)) throw new Error("expected TableNode fixture");
        node.markDirty();
      },
      { discrete: true },
    );
    flushEditor(fixture.editor);
    activateResize(table.rows[0]!.cells[0]!);
    expect(requireResizePortal().hidden).toBe(false);

    enabled.value = false;
    fixture.editor.update(
      () => {
        const node = $getNodeByKey(fixture.tableKey);
        if (!$isTableNode(node)) throw new Error("expected TableNode fixture");
        node.markDirty();
      },
      { discrete: true },
    );
    flushEditor(fixture.editor);
    expect(requireResizePortal().hidden).toBe(true);
  });

  it("materializes compressed auto-fit siblings while enforcing the dragged-column minimum", async () => {
    const fixture = await createResizeFixture(1, 3);
    cleanups.push(fixture.dispose);
    const table = requireTableElement(fixture.root);
    installTableGeometry(table, {
      left: 100,
      top: 100,
      columnWidths: [24, 24, 24],
      rowHeights: [40],
    });

    activateResize(table.rows[0]!.cells[0]!);
    let portal = requireResizePortal();
    const initialHandle = requireHandle(portal, "column", 0);
    pointer(initialHandle, "pointerdown", { x: 124, y: 120 }, 102);
    pointer(document, "pointerup", { x: 124, y: 120 }, 102);
    flushEditor(fixture.editor);
    expect(readTableState(fixture.editor, fixture.tableKey).columnWidths).toBe(
      undefined,
    );

    activateResize(table.rows[0]!.cells[0]!);
    portal = requireResizePortal();
    drag(
      requireHandle(portal, "column", 0),
      { x: 124, y: 120 },
      { x: 144, y: 120 },
      103,
    );
    flushEditor(fixture.editor);

    expect(
      readTableState(fixture.editor, fixture.tableKey).columnWidths,
    ).toEqual([44, 24, 24]);
  });

  it("allows column resize to grow the table beyond the current page inline size", async () => {
    const fixture = await createResizeFixture();
    cleanups.push(fixture.dispose);
    const table = requireTableElement(fixture.root);
    installTableGeometry(table, {
      left: 100,
      top: 100,
      columnWidths: [120, 120],
      rowHeights: [40, 40],
      availableInlineSize: 300,
    });

    activateResize(table.rows[0]!.cells[0]!);
    const portal = requireResizePortal();
    const columnHandle = requireHandle(portal, "column", 0);
    pointer(columnHandle, "pointerdown", { x: 220, y: 120 }, 101);
    pointer(document, "pointermove", { x: 360, y: 120 }, 101);

    expect(requireGuide(portal).style.left).toBe("359px");
    pointer(document, "pointerup", { x: 360, y: 120 }, 101);
    flushEditor(fixture.editor);
    expect(
      readTableState(fixture.editor, fixture.tableKey).columnWidths,
    ).toEqual([260, 120]);
  });

  it("commits direct row height and clamps both axes to the shared minimums", async () => {
    const fixture = await createResizeFixture();
    cleanups.push(fixture.dispose);
    const table = requireTableElement(fixture.root);
    installTableGeometry(table, {
      left: 80,
      top: 60,
      columnWidths: [120, 120],
      rowHeights: [64, 40],
    });
    const rowCommits: unknown[] = [];
    cleanups.push(
      fixture.editor.registerCommand(
        SET_TABLE_ROW_HEIGHT_COMMAND,
        (payload) => {
          rowCommits.push(payload);
          return false;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
    );

    activateResize(table.rows[0]!.cells[0]!);
    let portal = requireResizePortal();
    drag(
      requireHandle(portal, "row", 0),
      { x: 100, y: 124 },
      { x: 100, y: -1_000 },
      2,
    );
    flushEditor(fixture.editor);
    expect(readTableState(fixture.editor, fixture.tableKey).rowHeights).toEqual(
      [40, undefined],
    );
    expect(rowCommits).toEqual([
      {
        tableKey: fixture.tableKey,
        rowKey: fixture.rowKeys[0],
        height: 40,
      },
    ]);

    // Reinstall the reconciled test geometry after the row mutation and use
    // the same plan's 40px column minimum.
    installTableGeometry(table, {
      left: 80,
      top: 60,
      columnWidths: [120, 120],
      rowHeights: [40, 40],
    });
    activateResize(table.rows[0]!.cells[0]!);
    portal = requireResizePortal();
    drag(
      requireHandle(portal, "column", 0),
      { x: 200, y: 80 },
      { x: -1_000, y: 80 },
      3,
    );
    flushEditor(fixture.editor);
    expect(
      readTableState(fixture.editor, fixture.tableKey).columnWidths,
    ).toEqual([40, 120]);
  });

  it("does not commit without movement and cancels Escape or stale EditorState previews", async () => {
    const fixture = await createResizeFixture();
    cleanups.push(fixture.dispose);
    const table = requireTableElement(fixture.root);
    installTableGeometry(table, {
      left: 100,
      top: 100,
      columnWidths: [120, 120],
      rowHeights: [40, 40],
    });
    activateResize(table.rows[0]!.cells[0]!);
    const portal = requireResizePortal();
    let handle = requireHandle(portal, "column", 0);

    pointer(handle, "pointerdown", { x: 220, y: 120 }, 4);
    pointer(document, "pointerup", { x: 220, y: 120 }, 4);
    flushEditor(fixture.editor);
    expect(readTableState(fixture.editor, fixture.tableKey).columnWidths).toBe(
      undefined,
    );

    handle = requireHandle(portal, "column", 0);
    pointer(handle, "pointerdown", { x: 220, y: 120 }, 5);
    pointer(document, "pointermove", { x: 248, y: 120 }, 5);
    const escape = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Escape",
    });
    document.dispatchEvent(escape);
    pointer(document, "pointerup", { x: 248, y: 120 }, 5);
    flushEditor(fixture.editor);
    expect(escape.defaultPrevented).toBe(true);
    expect(readTableState(fixture.editor, fixture.tableKey).columnWidths).toBe(
      undefined,
    );

    handle = requireHandle(portal, "column", 0);
    pointer(handle, "pointerdown", { x: 220, y: 120 }, 6);
    pointer(document, "pointermove", { x: 252, y: 120 }, 6);
    fixture.editor.update(
      () => {
        const text = $getNodeByKey(fixture.textKeys[0]!);
        if (!$isTextNode(text)) {
          throw new Error("expected text target for stale resize test");
        }
        text.setTextContent("external");
      },
      { discrete: true },
    );
    const afterExternalUpdate = documentJson(fixture.editor);
    pointer(document, "pointerup", { x: 252, y: 120 }, 6);
    flushEditor(fixture.editor);
    expect(documentJson(fixture.editor)).toBe(afterExternalUpdate);
    const staleState = readTableState(fixture.editor, fixture.tableKey);
    expect(staleState.columnWidths).toBeUndefined();
    expect(staleState.text).toContain("external");
  });

  it.each(["pointercancel", "lostpointercapture"] as const)(
    "drops a DOM preview on %s without mutation",
    async (cancelEvent) => {
      const fixture = await createResizeFixture();
      cleanups.push(fixture.dispose);
      const table = requireTableElement(fixture.root);
      installTableGeometry(table, {
        left: 100,
        top: 100,
        columnWidths: [120, 120],
        rowHeights: [40, 40],
      });
      activateResize(table.rows[0]!.cells[0]!);
      const portal = requireResizePortal();
      const handle = requireHandle(portal, "column", 0);
      const before = documentJson(fixture.editor);

      pointer(handle, "pointerdown", { x: 220, y: 120 }, 17);
      pointer(document, "pointermove", { x: 252, y: 120 }, 17);
      pointer(document, cancelEvent, { x: 252, y: 120 }, 17);
      pointer(document, "pointerup", { x: 252, y: 120 }, 17);
      flushEditor(fixture.editor);

      expect(documentJson(fixture.editor)).toBe(before);
      expect(
        readTableState(fixture.editor, fixture.tableKey).columnWidths,
      ).toBeUndefined();
      expect(requireGuide(portal).hidden).toBe(true);
    },
  );

  it("removes DOM affordances while readonly or composing and on dispose", async () => {
    const fixture = await createResizeFixture();
    const table = requireTableElement(fixture.root);
    installTableGeometry(table, {
      left: 100,
      top: 100,
      columnWidths: [120, 120],
      rowHeights: [40, 40],
    });
    activateResize(table.rows[0]!.cells[0]!);
    let portal = requireResizePortal();
    expect(portal.hidden).toBe(false);

    fixture.editor.setEditable(false);
    expect(portal.hidden).toBe(true);
    fixture.editor.setEditable(true);
    activateResize(table.rows[0]!.cells[0]!);
    portal = requireResizePortal();
    expect(portal.hidden).toBe(false);

    fixture.editor.update(() => $setCompositionKey(fixture.textKeys[0]!), {
      discrete: true,
    });
    expect(portal.hidden).toBe(true);
    fixture.editor.update(() => $setCompositionKey(null), { discrete: true });

    await (
      window as unknown as {
        readonly happyDOM: { waitUntilComplete(): Promise<void> };
      }
    ).happyDOM.waitUntilComplete();
    fixture.dispose();
    expect(document.body.querySelector(resizePortalSelector())).toBeNull();
  });

  it("locks nested DOM resize to the deepest table under the pointer", async () => {
    const fixture = await createNestedResizeFixture();
    cleanups.push(fixture.dispose);
    const tables = [
      ...fixture.root.querySelectorAll<HTMLTableElement>("table"),
    ];
    const outer = tables.find((table) => table.querySelector("table") !== null);
    const inner = tables.find((table) => table.closest("td") !== null);
    if (outer === undefined || inner === undefined) {
      throw new Error("expected nested DOM tables");
    }
    installTableGeometry(outer, {
      left: 60,
      top: 60,
      columnWidths: [260, 120],
      rowHeights: [160],
    });
    installTableGeometry(inner, {
      left: 80,
      top: 90,
      columnWidths: [120, 120],
      rowHeights: [40],
    });

    activateResize(inner.rows[0]!.cells[0]!);
    const portal = requireResizePortal();
    const handle = requireHandle(portal, "column", 0);
    expect(handle.dataset.tableKey).toBe(fixture.innerTableKey);
    drag(handle, { x: 200, y: 110 }, { x: 222, y: 110 }, 7);
    flushEditor(fixture.editor);

    expect(
      readTableState(fixture.editor, fixture.innerTableKey).columnWidths,
    ).toEqual([142, 120]);
    expect(
      readTableState(fixture.editor, fixture.outerTableKey).columnWidths,
    ).toBeUndefined();
  });

  it("does not mount a hidden DOM resize runtime when the plugin is absent", async () => {
    const editor = createTestEditor(TableExtension);
    editor.update(
      () => $getRoot().clear().append($createTableNodeWithDimensions(1, 1)),
      { discrete: true },
    );
    const root = document.createElement("div");
    document.body.append(root);
    const surface = attachDomSurface(editor, { mode: "dom", root });
    await surface.ready;
    cleanups.push(() => {
      surface.dispose();
      editor.dispose();
    });
    const table = requireTableElement(root);
    installTableGeometry(table, {
      left: 10,
      top: 10,
      columnWidths: [120],
      rowHeights: [40],
    });

    activateResize(table.rows[0]!.cells[0]!);
    expect(document.body.querySelector(resizePortalSelector())).toBeNull();
  });
});

async function createResizeFixture(
  rows = 2,
  columns = 2,
  enabled?: ReadonlySignal<boolean>,
): Promise<ResizeFixture> {
  const editor = createTestEditor(
    enabled === undefined
      ? TableResizePluginExtension
      : configExtension(TableResizePluginExtension, { enabled }),
  );
  const unmount = mountTableResizeDom(editor, { container: document.body });
  let tableKey = "";
  let rowKeys: readonly string[] = [];
  let textKeys: readonly string[] = [];
  editor.update(
    () => {
      const table = $createTableNodeWithDimensions(rows, columns, false);
      tableKey = table.getKey();
      const nextRowKeys: string[] = [];
      const nextTextKeys: string[] = [];
      for (const row of table.getChildren()) {
        if (!$isTableRowNode(row)) {
          throw new Error("expected TableRowNode fixture");
        }
        nextRowKeys.push(row.getKey());
        for (const cell of row.getChildren()) {
          if (!$isTableCellNode(cell)) {
            throw new Error("expected TableCellNode fixture");
          }
          const paragraph = cell.getFirstChild();
          if (!$isElementNode(paragraph)) {
            throw new Error("expected cell paragraph fixture");
          }
          const textNode = $createTextNode(`cell-${nextTextKeys.length + 1}`);
          paragraph.append(textNode);
          nextTextKeys.push(textNode.getKey());
        }
      }
      rowKeys = Object.freeze(nextRowKeys);
      textKeys = Object.freeze(nextTextKeys);
      $getRoot().clear().append(table);
    },
    { discrete: true },
  );
  const root = document.createElement("div");
  document.body.append(root);
  const surface = attachDomSurface(editor, { mode: "dom", root });
  await surface.ready;
  return {
    editor,
    root,
    tableKey,
    rowKeys,
    textKeys,
    dispose() {
      unmount();
      surface.dispose();
      editor.dispose();
    },
  };
}

async function createNestedResizeFixture(): Promise<
  ResizeFixture & {
    readonly outerTableKey: string;
    readonly innerTableKey: string;
  }
> {
  const editor = createTestEditor(TableResizePluginExtension);
  const unmount = mountTableResizeDom(editor, { container: document.body });
  let outerTableKey = "";
  let innerTableKey = "";
  editor.update(
    () => {
      const outer = $createTableNodeWithDimensions(1, 2, false);
      const outerRow = outer.getFirstChild();
      if (!$isTableRowNode(outerRow)) {
        throw new Error("expected outer table row fixture");
      }
      const outerCell = outerRow.getFirstChild();
      if (!$isTableCellNode(outerCell)) {
        throw new Error("expected outer table fixture");
      }
      const inner = $createTableNodeWithDimensions(1, 2, false);
      outerCell.append(inner);
      outerTableKey = outer.getKey();
      innerTableKey = inner.getKey();
      $getRoot().clear().append(outer);
    },
    { discrete: true },
  );
  const root = document.createElement("div");
  document.body.append(root);
  const surface = attachDomSurface(editor, { mode: "dom", root });
  await surface.ready;
  return {
    editor,
    root,
    tableKey: outerTableKey,
    rowKeys: [],
    textKeys: [],
    outerTableKey,
    innerTableKey,
    dispose() {
      unmount();
      surface.dispose();
      editor.dispose();
    },
  };
}

function installTableGeometry(
  table: HTMLTableElement,
  geometry: {
    readonly left: number;
    readonly top: number;
    readonly columnWidths: readonly number[];
    readonly rowHeights: readonly number[];
    readonly availableInlineSize?: number;
  },
): void {
  const rows = [...table.rows].filter((row) => row.closest("table") === table);
  const width = geometry.columnWidths.reduce(
    (total, value) => total + value,
    0,
  );
  const height = geometry.rowHeights.reduce((total, value) => total + value, 0);
  const wrapper = table.closest<HTMLElement>(
    ".soeditor-table-scrollable-wrapper",
  );
  if (wrapper !== null) {
    const availableInlineSize = geometry.availableInlineSize ?? 480;
    stubRect(wrapper, {
      left: geometry.left,
      top: geometry.top,
      width: availableInlineSize,
      height,
    });
    Object.defineProperty(wrapper, "clientWidth", {
      configurable: true,
      value: availableInlineSize,
    });
    Object.defineProperty(wrapper, "clientHeight", {
      configurable: true,
      value: height,
    });
  }
  stubRect(table, {
    left: geometry.left,
    top: geometry.top,
    width,
    height,
  });
  let rowTop = geometry.top;
  rows.forEach((row, rowIndex) => {
    const rowHeight = geometry.rowHeights[rowIndex]!;
    stubRect(row, {
      left: geometry.left,
      top: rowTop,
      width,
      height: rowHeight,
    });
    let columnLeft = geometry.left;
    [...row.cells].forEach((cell, columnIndex) => {
      if (cell.closest("table") !== table) {
        return;
      }
      const columnWidth = geometry.columnWidths[columnIndex]!;
      stubRect(cell, {
        left: columnLeft,
        top: rowTop,
        width: columnWidth,
        height: rowHeight,
      });
      columnLeft += columnWidth;
    });
    rowTop += rowHeight;
  });
}

function stubRect(
  element: Element,
  rect: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  },
): void {
  const value = {
    ...rect,
    x: rect.left,
    y: rect.top,
    right: rect.left + rect.width,
    bottom: rect.top + rect.height,
    toJSON() {
      return this;
    },
  } satisfies DOMRect;
  Object.defineProperty(element, "getBoundingClientRect", {
    configurable: true,
    value: () => value,
  });
}

function activateResize(cell: HTMLTableCellElement): void {
  pointer(cell, "pointermove", { x: 110, y: 110 }, 99);
}

function drag(
  handle: HTMLElement,
  start: { readonly x: number; readonly y: number },
  end: { readonly x: number; readonly y: number },
  pointerId: number,
): void {
  pointer(handle, "pointerdown", start, pointerId);
  pointer(document, "pointermove", end, pointerId);
  pointer(document, "pointerup", end, pointerId);
}

function pointer(
  target: EventTarget,
  type:
    | "pointerdown"
    | "pointermove"
    | "pointerup"
    | "pointercancel"
    | "lostpointercapture",
  point: { readonly x: number; readonly y: number },
  pointerId: number,
): PointerEvent {
  const event = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    buttons:
      type === "pointerup" ||
      type === "pointercancel" ||
      type === "lostpointercapture"
        ? 0
        : 1,
    clientX: point.x,
    clientY: point.y,
    pointerId,
  });
  target.dispatchEvent(event);
  return event;
}

function requireResizePortal(): HTMLDivElement {
  const portal = document.body.querySelector<HTMLDivElement>(
    resizePortalSelector(),
  );
  if (portal === null) {
    throw new Error("expected DOM table resize portal");
  }
  return portal;
}

function requireHandle(
  portal: HTMLElement,
  axis: "column" | "row",
  index: number,
): HTMLDivElement {
  const handle = portal.querySelector<HTMLDivElement>(
    `[data-resize-axis="${axis}"][data-track-index="${index}"]`,
  );
  if (handle === null) {
    throw new Error(`expected ${axis} resize handle ${index}`);
  }
  return handle;
}

function requireGuide(portal: HTMLElement): HTMLDivElement {
  const guide = portal.querySelector<HTMLDivElement>(
    `.${SOEDITOR_TABLE_RESIZE_DOM_CLASS_NAMES.guide}`,
  );
  if (guide === null) {
    throw new Error("expected resize preview guide");
  }
  return guide;
}

function resizePortalSelector(): string {
  return `.${SOEDITOR_TABLE_RESIZE_DOM_CLASS_NAMES.portal}`;
}

function requireTableElement(root: HTMLElement): HTMLTableElement {
  const table = root.querySelector<HTMLTableElement>("table");
  if (table === null) {
    throw new Error("expected DOM table fixture");
  }
  return table;
}

function readTableState(
  editor: LexicalEditor,
  tableKey: string,
): {
  readonly columnWidths: readonly number[] | undefined;
  readonly rowHeights: readonly (number | undefined)[];
  readonly text: string;
} {
  return editor.getEditorState().read(() => {
    const table = $getNodeByKey(tableKey);
    if (!$isTableNode(table)) {
      throw new Error(`expected TableNode ${tableKey}`);
    }
    return {
      columnWidths: table.getColWidths(),
      rowHeights: table.getChildren().map((row) => {
        if (!$isTableRowNode(row)) {
          throw new Error("expected direct TableRowNode");
        }
        return row.getHeight();
      }),
      text: table.getTextContent(),
    };
  });
}

function documentJson(editor: LexicalEditor): string {
  return JSON.stringify(editor.getEditorState().toJSON());
}

function flushEditor(editor: LexicalEditor): void {
  editor.read(() => undefined);
}
