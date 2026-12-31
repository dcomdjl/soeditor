import { signal, type ReadonlySignal } from "@lexical/extension";
import { mountTableControlsDom } from "../ui/dom/index.js";
// @vitest-environment happy-dom

import {
  $createTableNodeWithDimensions,
  $isTableCellNode,
  $isTableNode,
  $isTableRowNode,
} from "@lexical/table";
import {
  $getNodeByKey,
  $getRoot,
  $isTextNode,
  $setCompositionKey,
  configExtension,
  type LexicalEditor,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";

import { attachTestSurface, createTestEditor } from "@soeditor/testing";
import { attachDomSurface } from "@soeditor/surface-dom";

import { TableControlsPluginExtension } from "../plugins/controls/index.js";
import { SOEDITOR_TABLE_CONTROLS_DOM_CLASS_NAMES } from "../interaction/controls/dom-view.js";
import { $setTableRowProperties } from "../document/row-properties.js";
import { TableEditingPluginExtension } from "../plugins/editing/index.js";
import { TABLE_CONTROLS_ACTION_COMMAND } from "../interaction/controls/commands.js";

interface ControlsFixture {
  readonly editor: LexicalEditor & { dispose(): void };
  readonly root: HTMLDivElement;
  readonly tableKey: string;
  readonly textKeys: readonly string[];
  readonly dispose: () => void;
}

describe("@soeditor/table controls plugin", () => {
  const cleanups: Array<() => void> = [];

  afterEach(async () => {
    // happy-dom schedules MutationObserver delivery as a managed async task.
    // Let Lexical's TableObserver consume committed table mutations while its
    // DOM mapping is still mounted, matching browser microtask ordering.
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

  it("withdraws and restores DOM Controls when structure permission changes", async () => {
    const enabled = signal(true);
    const fixture = await createControlsFixture(2, enabled);
    cleanups.push(fixture.dispose);
    const table = requireTableElement(fixture.root);
    installTableGeometry(table);
    selectText(fixture.editor, fixture.textKeys[1]!);
    const portal = requireControlsPortal();
    expect(portal.hidden).toBe(false);
    const before = fixture.editor.getEditorState().toJSON();
    enabled.value = false;
    fixture.editor.update(() => $getNodeByKey(fixture.tableKey)!.markDirty(), {
      discrete: true,
    });
    await flushControlsSync();
    expect(portal.hidden).toBe(true);
    expect(fixture.editor.getEditorState().toJSON()).toEqual(before);
    enabled.value = true;
    fixture.editor.update(() => $getNodeByKey(fixture.tableKey)!.markDirty(), {
      discrete: true,
    });
    await flushControlsSync();
    expect(portal.hidden).toBe(false);
  });

  it("projects top/right focus rails and appends rows or columns from edge buttons", async () => {
    const fixture = await createControlsFixture();
    cleanups.push(fixture.dispose);
    const table = requireTableElement(fixture.root);
    installTableGeometry(table);

    selectText(fixture.editor, fixture.textKeys[1]!);

    const portal = requireControlsPortal();
    expect(portal.hidden).toBe(false);
    const columnRail = requireRail(portal, "column");
    const rowRail = requireRail(portal, "row");
    expect(columnRail.style.left).toBe("100px");
    expect(columnRail.style.top).toBe("84px");
    expect(columnRail.style.width).toBe("300px");
    expect(rowRail.style.left).toBe("406px");
    expect(rowRail.style.top).toBe("100px");
    expect(rowRail.style.height).toBe("80px");

    const columnSegments = controlSegments(columnRail);
    const rowSegments = controlSegments(rowRail);
    expect(columnSegments).toHaveLength(3);
    expect(rowSegments).toHaveLength(2);
    expect(columnSegments.map(({ style }) => style.width)).toEqual([
      "90px",
      "120px",
      "90px",
    ]);
    expect(columnSegments[1]?.dataset.active).toBe("true");
    expect(rowSegments[0]?.dataset.active).toBe("true");
    expect(columnSegments[1]?.getAttribute("aria-pressed")).toBe("true");

    clickButton(portal, "column");
    clickButton(portal, "row");
    flushEditor(fixture.editor);
    expect(readTableShape(fixture.editor, fixture.tableKey)).toEqual({
      rows: 3,
      columns: 4,
    });
    // Geometry is only ever read from the reconciled layout; re-layout the
    // grown table as a browser would before the next sync.
    installTableGeometryAt(requireTableElement(fixture.root), {
      left: 100,
      top: 100,
      columnWidths: [90, 120, 90, 90],
      rowHeight: 40,
    });

    fixture.editor.setEditable(false);
    expect(requireAddButton(portal, "column").hidden).toBe(true);
    expect(requireAddButton(portal, "row").hidden).toBe(true);
  });

  it("measures visible row rails and maps reorder across a hidden logical row", async () => {
    const fixture = await createControlsFixture(3);
    cleanups.push(fixture.dispose);
    fixture.editor.update(
      () => {
        const table = $getNodeByKey(fixture.tableKey);
        const hidden = $isTableNode(table) ? table.getChildAtIndex(1) : null;
        if (!$isTableRowNode(hidden)) throw new Error("Expected row");
        $setTableRowProperties(hidden, { name: "", visible: false });
      },
      { discrete: true },
    );
    const table = requireTableElement(fixture.root);
    installTableGeometry(table);
    stubRect(table, { left: 100, top: 100, width: 300, height: 80 });
    stubRect(table.rows[1]!, { left: 100, top: 140, width: 300, height: 0 });
    stubRect(table.rows[2]!, { left: 100, top: 140, width: 300, height: 40 });
    selectText(fixture.editor, fixture.textKeys[0]!);
    const segments = controlSegments(
      requireRail(requireControlsPortal(), "row"),
    );
    expect(segments).toHaveLength(2);
    expect(segments.map(({ style }) => style.height)).toEqual(["40px", "40px"]);
    expect(segments.map(({ dataset }) => dataset.controlIndex)).toEqual([
      "0",
      "1",
    ]);
    fixture.root.dispatchEvent(
      new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "ArrowDown",
        altKey: true,
      }),
    );
    flushEditor(fixture.editor);
    expect(readPhysicalCellTexts(fixture.editor, fixture.tableKey)).toEqual([
      ["D", "E", "F"],
      ["G", "H", "I"],
      ["A", "B", "C"],
    ]);
  });

  it("moves simple columns and rows through pointer drag handles", async () => {
    const fixture = await createControlsFixture();
    cleanups.push(fixture.dispose);
    const table = requireTableElement(fixture.root);
    installTableGeometry(table);
    selectText(fixture.editor, fixture.textKeys[0]!);

    let portal = requireControlsPortal();
    let columnRail = requireRail(portal, "column");
    dragSegment(controlSegments(columnRail)[0]!, {
      pointerId: 7,
      from: { x: 150, y: 89 },
      to: { x: 350, y: 89 },
    });
    flushEditor(fixture.editor);
    expect(readPhysicalCellTexts(fixture.editor, fixture.tableKey)).toEqual([
      ["B", "C", "A"],
      ["E", "F", "D"],
    ]);
    installTableGeometry(requireTableElement(fixture.root));
    selectText(fixture.editor, fixture.textKeys[0]!);

    portal = requireControlsPortal();
    const rowRail = requireRail(portal, "row");
    dragSegment(controlSegments(rowRail)[0]!, {
      pointerId: 8,
      from: { x: 411, y: 120 },
      to: { x: 411, y: 160 },
    });
    flushEditor(fixture.editor);
    expect(readPhysicalCellTexts(fixture.editor, fixture.tableKey)).toEqual([
      ["E", "F", "D"],
      ["B", "C", "A"],
    ]);
  });

  it("uses the same cell-focused Alt+Arrow reorder chord as Canvas", async () => {
    const fixture = await createControlsFixture();
    cleanups.push(fixture.dispose);
    selectText(fixture.editor, fixture.textKeys[1]!);

    const move = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "ArrowRight",
      altKey: true,
    });
    fixture.root.dispatchEvent(move);
    flushEditor(fixture.editor);

    expect(move.defaultPrevented).toBe(true);
    expect(readPhysicalCellTexts(fixture.editor, fixture.tableKey)).toEqual([
      ["A", "C", "B"],
      ["D", "F", "E"],
    ]);

    fixture.editor.setEditable(false);
    const rejected = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "ArrowLeft",
      altKey: true,
    });
    fixture.root.dispatchEvent(rejected);
    flushEditor(fixture.editor);
    expect(rejected.defaultPrevented).toBe(true);
    expect(readPhysicalCellTexts(fixture.editor, fixture.tableKey)).toEqual([
      ["A", "C", "B"],
      ["D", "F", "E"],
    ]);
  });

  it("keeps Controls inert while a cell IME composition is active", async () => {
    const fixture = await createControlsFixture();
    cleanups.push(fixture.dispose);
    const table = requireTableElement(fixture.root);
    installTableGeometry(table);
    selectText(fixture.editor, fixture.textKeys[0]!);
    fixture.editor.update(
      () => {
        $setCompositionKey(fixture.textKeys[0]!);
      },
      { discrete: true },
    );
    expect(fixture.editor.isComposing()).toBe(true);
    const before = readPhysicalCellTexts(fixture.editor, fixture.tableKey);
    const portal = requireControlsPortal();

    const reorder = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "ArrowRight",
      altKey: true,
    });
    fixture.root.dispatchEvent(reorder);
    clickButton(portal, "column");
    flushEditor(fixture.editor);

    expect(reorder.defaultPrevented).toBe(false);
    expect(requireAddButton(portal, "column").hidden).toBe(true);
    expect(controlSegments(requireRail(portal, "column"))[0]?.disabled).toBe(
      true,
    );
    expect(readPhysicalCellTexts(fixture.editor, fixture.tableKey)).toEqual(
      before,
    );

    fixture.editor.update(
      () => {
        $setCompositionKey(null);
      },
      { discrete: true },
    );
  });

  it("consumes rejected Alt+Arrow chords on DOM rails and append buttons", async () => {
    const fixture = await createControlsFixture();
    cleanups.push(fixture.dispose);
    const table = requireTableElement(fixture.root);
    installTableGeometry(table);
    selectText(fixture.editor, fixture.textKeys[0]!);

    let portal = requireControlsPortal();
    let columnSegments = controlSegments(requireRail(portal, "column"));
    const boundary = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "ArrowRight",
      altKey: true,
    });
    columnSegments.at(-1)!.dispatchEvent(boundary);
    expect(boundary.defaultPrevented).toBe(true);

    const addButtonChord = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "ArrowLeft",
      altKey: true,
    });
    requireAddButton(portal, "column").dispatchEvent(addButtonChord);
    expect(addButtonChord.defaultPrevented).toBe(true);

    fixture.editor.setEditable(false);
    portal = requireControlsPortal();
    columnSegments = controlSegments(requireRail(portal, "column"));
    const readonly = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "ArrowRight",
      altKey: true,
    });
    columnSegments[0]!.dispatchEvent(readonly);
    expect(readonly.defaultPrevented).toBe(true);
    expect(readPhysicalCellTexts(fixture.editor, fixture.tableKey)).toEqual([
      ["A", "B", "C"],
      ["D", "E", "F"],
    ]);
  });

  it("rejects a stale move intent whose source identity no longer matches the track", async () => {
    const fixture = await createControlsFixture();
    cleanups.push(fixture.dispose);
    const [firstCellKey, secondCellKey] = readFirstRowCellKeys(
      fixture.editor,
      fixture.tableKey,
    );
    if (firstCellKey === undefined || secondCellKey === undefined) {
      throw new Error("expected two source cells");
    }

    expect(
      fixture.editor.dispatchCommand(TABLE_CONTROLS_ACTION_COMMAND, {
        kind: "move",
        gridKey: fixture.tableKey,
        axis: "column",
        sourceCellKey: secondCellKey,
        fromIndex: 0,
        toIndex: 2,
      }),
    ).toBe(false);
    flushEditor(fixture.editor);
    expect(readPhysicalCellTexts(fixture.editor, fixture.tableKey)).toEqual([
      ["A", "B", "C"],
      ["D", "E", "F"],
    ]);
  });

  it("cancels an active reorder lease on Escape", async () => {
    const fixture = await createControlsFixture();
    cleanups.push(fixture.dispose);
    const table = requireTableElement(fixture.root);
    installTableGeometry(table);
    selectText(fixture.editor, fixture.textKeys[0]!);
    const portal = requireControlsPortal();
    const segment = controlSegments(requireRail(portal, "column"))[0]!;

    segment.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 150,
        clientY: 89,
        pointerId: 17,
      }),
    );
    document.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        cancelable: true,
        clientX: 350,
        clientY: 89,
        pointerId: 17,
      }),
    );
    const escape = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Escape",
    });
    document.dispatchEvent(escape);
    document.dispatchEvent(
      new PointerEvent("pointerup", {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 350,
        clientY: 89,
        pointerId: 17,
      }),
    );
    flushEditor(fixture.editor);

    expect(escape.defaultPrevented).toBe(true);
    expect(portal.dataset.dragging).toBeUndefined();
    expect(readPhysicalCellTexts(fixture.editor, fixture.tableKey)).toEqual([
      ["A", "B", "C"],
      ["D", "E", "F"],
    ]);
  });

  it("ignores a nested colgroup and preserves focused track identity on geometry refresh", async () => {
    const fixture = await createControlsFixture();
    cleanups.push(fixture.dispose);
    const table = requireTableElement(fixture.root);
    installTableGeometry(table);
    const nested = document.createElement("table");
    const nestedColgroup = document.createElement("colgroup");
    for (let index = 0; index < 3; index += 1) {
      const column = document.createElement("col");
      stubRect(column, {
        left: 700 + index * 10,
        top: 0,
        width: 10,
        height: 0,
      });
      nestedColgroup.append(column);
    }
    nested.append(nestedColgroup);
    table.rows[0]?.cells[0]?.append(nested);
    selectText(fixture.editor, fixture.textKeys[1]!);

    const portal = requireControlsPortal();
    const columnRail = requireRail(portal, "column");
    let segments = controlSegments(columnRail);
    expect(segments.map(({ style }) => style.width)).toEqual([
      "90px",
      "120px",
      "90px",
    ]);
    segments[1]!.focus();
    window.dispatchEvent(new Event("resize"));
    await flushControlsSync();
    segments = controlSegments(columnRail);
    expect(document.activeElement).toBe(segments[1]);
  });

  it("clips controls to the scrollable viewport and follows horizontal scroll", async () => {
    const fixture = await createControlsFixture();
    cleanups.push(fixture.dispose);
    const table = requireTableElement(fixture.root);
    const wrapper = requireScrollableWrapper(table);
    stubRect(wrapper, { left: 100, top: 100, width: 300, height: 92 });
    stubClientSize(wrapper, { width: 300, height: 80 });
    installTableGeometryAt(table, {
      left: 50,
      top: 100,
      columnWidths: [280, 280, 280],
      rowHeight: 40,
    });

    selectText(fixture.editor, fixture.textKeys[1]!);

    const portal = requireControlsPortal();
    const columnRail = requireRail(portal, "column");
    const rowRail = requireRail(portal, "row");
    expect(columnRail.style.left).toBe("100px");
    expect(columnRail.style.width).toBe("300px");
    expect(rowRail.style.left).toBe("406px");
    expect(rowRail.style.height).toBe("80px");
    expect(requireAddButton(portal, "column").style.left).toBe("402px");
    expect(requireAddButton(portal, "row").style.top).toBe("186px");

    let columnSegments = controlSegments(columnRail);
    expect(
      columnSegments.map(({ dataset, style }) => ({
        index: dataset.controlIndex,
        left: style.left,
        width: style.width,
      })),
    ).toEqual([
      { index: "0", left: "0px", width: "230px" },
      { index: "1", left: "230px", width: "70px" },
    ]);
    expect(columnSegments[1]?.dataset.active).toBe("true");
    expect(columnSegments[0]?.dataset.movable).toBe("true");

    installTableGeometryAt(table, {
      left: -120,
      top: 100,
      columnWidths: [280, 280, 280],
      rowHeight: 40,
    });
    wrapper.dispatchEvent(new Event("scroll"));
    await flushControlsSync();

    expect(columnRail.style.left).toBe("100px");
    expect(columnRail.style.width).toBe("300px");
    expect(rowRail.style.left).toBe("406px");
    columnSegments = controlSegments(columnRail);
    expect(
      columnSegments.map(({ dataset, style }) => ({
        index: dataset.controlIndex,
        left: style.left,
        width: style.width,
      })),
    ).toEqual([
      { index: "0", left: "0px", width: "60px" },
      { index: "1", left: "60px", width: "240px" },
    ]);
    expect(columnSegments[1]?.dataset.active).toBe("true");
  });
});

async function createControlsFixture(
  rows = 2,
  structureEditing?: ReadonlySignal<boolean>,
): Promise<ControlsFixture> {
  const editor = createTestEditor(
    TableControlsPluginExtension,
    ...(structureEditing === undefined
      ? []
      : [
          configExtension(TableEditingPluginExtension, {
            structureEditing,
          }),
        ]),
  );
  const unmount = mountTableControlsDom(editor, { container: document.body });
  let tableKey = "";
  const textKeys: string[] = [];
  editor.update(
    () => {
      const table = $createTableNodeWithDimensions(rows, 3, false);
      const labels = ["A", "B", "C", "D", "E", "F", "G", "H", "I"];
      let labelIndex = 0;
      for (const row of table.getChildren()) {
        if (!$isTableRowNode(row)) {
          throw new Error("expected TableRowNode");
        }
        for (const cell of row.getChildren()) {
          if (!$isTableCellNode(cell)) {
            throw new Error("expected TableCellNode");
          }
          const text = cell.getFirstDescendant();
          if (!$isTextNode(text)) {
            throw new Error("expected cell TextNode");
          }
          text.setTextContent(labels[labelIndex++]!);
          textKeys.push(text.getKey());
        }
      }
      tableKey = table.getKey();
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
    textKeys,
    dispose() {
      unmount();
      surface.dispose();
      editor.dispose();
    },
  };
}

function installTableGeometry(table: HTMLTableElement): void {
  installTableGeometryAt(table, {
    left: 100,
    top: 100,
    columnWidths: [90, 120, 90],
    rowHeight: 40,
  });
}

function installTableGeometryAt(
  table: HTMLTableElement,
  geometry: {
    readonly left: number;
    readonly top: number;
    readonly columnWidths: readonly number[];
    readonly rowHeight: number;
  },
): void {
  const rows = [...table.rows].filter((row) => row.closest("table") === table);
  const width = geometry.columnWidths.reduce(
    (total, columnWidth) => total + columnWidth,
    0,
  );
  stubRect(table, {
    left: geometry.left,
    top: geometry.top,
    width,
    height: rows.length * geometry.rowHeight,
  });
  // The scrollable wrapper is the only viewport source; default it to the
  // table box unless a test stubs a narrower viewport explicitly.
  const wrapper = table.parentElement;
  if (wrapper !== null && !Object.hasOwn(wrapper, "clientWidth")) {
    stubRect(wrapper, {
      left: geometry.left,
      top: geometry.top,
      width,
      height: rows.length * geometry.rowHeight,
    });
    stubClientSize(wrapper, {
      width,
      height: rows.length * geometry.rowHeight,
    });
  }
  [...table.rows]
    .filter((row) => row.closest("table") === table)
    .forEach((row, index) => {
      stubRect(row, {
        left: geometry.left,
        top: geometry.top + index * geometry.rowHeight,
        width,
        height: geometry.rowHeight,
      });
    });
  const columnGeometry = geometry.columnWidths.map((columnWidth, index) => ({
    left:
      geometry.left +
      geometry.columnWidths
        .slice(0, index)
        .reduce((total, value) => total + value, 0),
    width: columnWidth,
  }));
  for (const row of [...table.rows].filter(
    (candidate) => candidate.closest("table") === table,
  )) {
    [...row.cells].forEach((cell, index) => {
      const column = columnGeometry[index];
      if (column !== undefined) {
        stubRect(cell, {
          left: column.left,
          top: row.getBoundingClientRect().top,
          width: column.width,
          height: geometry.rowHeight,
        });
      }
    });
  }
}

function stubClientSize(
  element: HTMLElement,
  size: { readonly width: number; readonly height: number },
): void {
  Object.defineProperties(element, {
    clientWidth: {
      configurable: true,
      value: size.width,
    },
    clientHeight: {
      configurable: true,
      value: size.height,
    },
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

function selectText(editor: LexicalEditor, textKey: string): void {
  editor.update(
    () => {
      const text = $getNodeByKey(textKey);
      if (!$isTextNode(text)) {
        throw new Error(`expected TextNode ${textKey}`);
      }
      text.select(0, 0);
    },
    { discrete: true },
  );
}

function requireControlsPortal(): HTMLDivElement {
  const portal = document.body.querySelector<HTMLDivElement>(
    `.${SOEDITOR_TABLE_CONTROLS_DOM_CLASS_NAMES.portal}`,
  );
  if (portal === null) {
    throw new Error("expected table controls portal");
  }
  return portal;
}

function requireRail(
  portal: HTMLElement,
  axis: "column" | "row",
): HTMLDivElement {
  const rail = portal.querySelector<HTMLDivElement>(
    `[data-control-rail="${axis}"]`,
  );
  if (rail === null) {
    throw new Error(`expected ${axis} control rail`);
  }
  return rail;
}

function controlSegments(rail: HTMLElement): HTMLButtonElement[] {
  return [...rail.querySelectorAll<HTMLButtonElement>("[data-control-index]")];
}

function requireAddButton(
  portal: HTMLElement,
  axis: "column" | "row",
): HTMLButtonElement {
  const button = portal.querySelector<HTMLButtonElement>(
    `[data-add-axis="${axis}"]`,
  );
  if (button === null) {
    throw new Error(`expected ${axis} append button`);
  }
  return button;
}

function clickButton(portal: HTMLElement, axis: "column" | "row"): void {
  requireAddButton(portal, axis).dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true }),
  );
}

function dragSegment(
  segment: HTMLButtonElement,
  input: {
    readonly pointerId: number;
    readonly from: { readonly x: number; readonly y: number };
    readonly to: { readonly x: number; readonly y: number };
  },
): void {
  segment.dispatchEvent(
    new PointerEvent("pointerdown", {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: input.from.x,
      clientY: input.from.y,
      pointerId: input.pointerId,
    }),
  );
  document.dispatchEvent(
    new PointerEvent("pointermove", {
      bubbles: true,
      cancelable: true,
      clientX: input.to.x,
      clientY: input.to.y,
      pointerId: input.pointerId,
    }),
  );
  document.dispatchEvent(
    new PointerEvent("pointerup", {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: input.to.x,
      clientY: input.to.y,
      pointerId: input.pointerId,
    }),
  );
}

function requireTableElement(root: HTMLElement): HTMLTableElement {
  const table = root.querySelector<HTMLTableElement>("table");
  if (table === null) {
    throw new Error("expected table element");
  }
  return table;
}

function requireScrollableWrapper(table: HTMLTableElement): HTMLElement {
  const wrapper = table.closest<HTMLElement>(
    ".soeditor-table-scrollable-wrapper",
  );
  if (wrapper === null) {
    throw new Error("expected table scrollable wrapper");
  }
  return wrapper;
}

function readTableShape(
  editor: LexicalEditor,
  tableKey: string,
): { readonly rows: number; readonly columns: number } {
  return editor.getEditorState().read(() => {
    const table = $getNodeByKey(tableKey);
    if (!$isTableNode(table)) {
      throw new Error("expected TableNode");
    }
    return {
      rows: table.getChildrenSize(),
      columns: table.getColumnCount(),
    };
  });
}

function readPhysicalCellTexts(
  editor: LexicalEditor,
  tableKey: string,
): readonly (readonly string[])[] {
  return editor.getEditorState().read(() => {
    const table = $getNodeByKey(tableKey);
    if (!$isTableNode(table)) {
      throw new Error("expected TableNode");
    }
    return table.getChildren().map((row) => {
      if (!$isTableRowNode(row)) {
        throw new Error("expected TableRowNode");
      }
      return row.getChildren().map((cell) => {
        if (!$isTableCellNode(cell)) {
          throw new Error("expected TableCellNode");
        }
        return cell.getTextContent();
      });
    });
  });
}

function readFirstRowCellKeys(
  editor: LexicalEditor,
  tableKey: string,
): readonly string[] {
  return editor.getEditorState().read(() => {
    const table = $getNodeByKey(tableKey);
    const row = $isTableNode(table) ? table.getFirstChild() : null;
    if (!$isTableRowNode(row)) {
      throw new Error("expected first TableRowNode");
    }
    return row.getChildren().map((cell) => {
      if (!$isTableCellNode(cell)) {
        throw new Error("expected TableCellNode");
      }
      return cell.getKey();
    });
  });
}

function flushEditor(editor: LexicalEditor): void {
  editor.read(() => undefined);
}

async function flushControlsSync(): Promise<void> {
  await new Promise<void>((resolve) => {
    window.requestAnimationFrame(() => resolve());
  });
}
