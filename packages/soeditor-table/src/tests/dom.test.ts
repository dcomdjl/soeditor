// @vitest-environment happy-dom

import {
  $createTableNodeWithDimensions,
  $isTableCellNode,
  $isTableNode,
  $isTableRowNode,
} from "@lexical/table";
import { configExtension } from "@lexical/extension";
import { $getNodeByKey, $getRoot, $isTextNode } from "lexical";
import { afterEach, describe, expect, it } from "vitest";

import { createTestEditor } from "@soeditor/testing";
import { attachDomSurface } from "@soeditor/surface-dom";

import { SOEDITOR_TABLE_DOM_CLASS_NAMES } from "../presentation/dom/theme.js";
import { TableExtension } from "../extension.js";
import { DEFAULT_TABLE_VISUAL_THEME } from "../presentation/visual-theme.js";

describe("@soeditor/table DOM", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  it("uses official table DOM semantics with the package theme", async () => {
    const editor = createTestEditor(
      configExtension(TableExtension, {
        defaultColumnWidth: 137,
        minimumColumnWidth: 43,
        minimumRowHeight: 47,
        cellPadding: 9,
        minimumLineHeight: 23,
        headerFontWeight: 650,
        visualTheme: {
          ...DEFAULT_TABLE_VISUAL_THEME,
          accent: "#7c3aed",
          border: "#a78bfa",
          headerSurface: "#ede9fe",
        },
      }),
    );
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const table = $createTableNodeWithDimensions(2, 2, true);
        table.setRowStriping(true);
        table.setFrozenColumns(1);
        table.setFrozenRows(1);
        const secondRow = table.getChildAtIndex(1);
        if (!$isTableRowNode(secondRow)) {
          throw new Error("expected second row");
        }
        secondRow.setHeight(52);
        const cell = secondRow.getChildAtIndex(1);
        if (!$isTableCellNode(cell)) {
          throw new Error("expected second-row cell");
        }
        const text = cell.getFirstDescendant();
        if (!$isTextNode(text)) {
          throw new Error("expected cell text");
        }
        text.setTextContent("value");
        cell.setBackgroundColor("rgb(254, 243, 199)");
        cell.setVerticalAlign("middle");
        $getRoot().clear().append(table);
      },
      { discrete: true },
    );

    const root = document.createElement("div");
    document.body.appendChild(root);
    const surface = attachDomSurface(editor, { mode: "dom", root });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    expect(root.style.getPropertyValue("--soeditor-table-accent")).toBe(
      "#7c3aed",
    );
    expect(root.style.getPropertyValue("--soeditor-table-border")).toBe(
      "#a78bfa",
    );
    expect(
      root.style.getPropertyValue("--soeditor-table-header-background"),
    ).toBe("#ede9fe");
    expect(
      root.style.getPropertyValue("--soeditor-table-default-column-width"),
    ).toBe("137px");
    expect(
      root.style.getPropertyValue("--soeditor-table-minimum-auto-column-width"),
    ).toBe("24px");
    expect(
      root.style.getPropertyValue("--soeditor-table-minimum-column-width"),
    ).toBe("43px");
    expect(
      root.style.getPropertyValue("--soeditor-table-minimum-row-height"),
    ).toBe("47px");
    expect(root.style.getPropertyValue("--soeditor-table-cell-padding")).toBe(
      "9px",
    );
    expect(
      root.style.getPropertyValue("--soeditor-table-minimum-line-height"),
    ).toBe("23px");
    expect(
      root.style.getPropertyValue("--soeditor-table-header-font-weight"),
    ).toBe("650");

    const wrapper = root.querySelector<HTMLDivElement>(
      `.${SOEDITOR_TABLE_DOM_CLASS_NAMES.scrollableWrapper}`,
    );
    const table = root.querySelector<HTMLTableElement>("table");
    expect(wrapper).not.toBeNull();
    expect(wrapper?.tabIndex).toBe(-1);
    expect(wrapper?.contains(table)).toBe(true);
    expect(
      table?.classList.contains(SOEDITOR_TABLE_DOM_CLASS_NAMES.table),
    ).toBe(true);
    expect(wrapper?.dataset.soeditorTableColumnSizing).toBe("auto");
    expect(
      wrapper?.style.getPropertyValue(
        "--soeditor-table-auto-minimum-inline-size",
      ),
    ).toBe("48px");
    expect(
      table?.classList.contains(SOEDITOR_TABLE_DOM_CLASS_NAMES.rowStriping),
    ).toBe(true);
    expect(table?.getAttribute("data-lexical-row-striping")).toBe("true");
    expect(table?.querySelectorAll("tr")).toHaveLength(2);
    expect(table?.querySelectorAll("th")).toHaveLength(3);
    expect(table?.querySelectorAll("td")).toHaveLength(1);
    // Lexical omits the colgroup while no explicit column widths exist
    // (auto sizing, #8850); column geometry then falls back to cell tracks.
    const columns =
      table?.querySelectorAll<HTMLTableColElement>(":scope > colgroup > col") ??
      [];
    expect(columns).toHaveLength(0);

    const valueCell = [...(table?.querySelectorAll("td") ?? [])].find(
      (cell) => cell.textContent === "value",
    );
    expect(
      valueCell?.classList.contains(SOEDITOR_TABLE_DOM_CLASS_NAMES.cell),
    ).toBe(true);
    expect(valueCell?.style.backgroundColor).toBe("rgb(254, 243, 199)");
    expect(valueCell?.style.verticalAlign).toBe("middle");
    expect(valueCell?.parentElement?.style.height).toBe("52px");
  });

  it("keeps persisted official colWidths authoritative over CSS defaults", async () => {
    const editor = createTestEditor(TableExtension);
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const table = $createTableNodeWithDimensions(1, 2, false);
        table.setColWidths([96, 144]);
        $getRoot().clear().append(table);
      },
      { discrete: true },
    );

    const root = document.createElement("div");
    document.body.appendChild(root);
    const surface = attachDomSurface(editor, { mode: "dom", root });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    expect(
      [
        ...root.querySelectorAll<HTMLTableColElement>(
          ".soeditor-table > colgroup > col",
        ),
      ].map((column) => column.style.width),
    ).toEqual(["96px", "144px"]);
    const wrapper = root.querySelector<HTMLElement>(
      ".soeditor-table-scrollable-wrapper",
    );
    expect(wrapper?.dataset.soeditorTableColumnSizing).toBe("fixed");
    expect(
      wrapper?.style.getPropertyValue(
        "--soeditor-table-auto-minimum-inline-size",
      ),
    ).toBe("");
  });

  it("switches DOM presentation between automatic and explicit widths from official colWidths", async () => {
    const editor = createTestEditor(TableExtension);
    cleanups.push(() => editor.dispose());
    let tableKey = "";
    editor.update(
      () => {
        const table = $createTableNodeWithDimensions(1, 2, false);
        tableKey = table.getKey();
        $getRoot().clear().append(table);
      },
      { discrete: true },
    );

    const root = document.createElement("div");
    document.body.appendChild(root);
    const surface = attachDomSurface(editor, { mode: "dom", root });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const wrapper = root.querySelector<HTMLElement>(
      ".soeditor-table-scrollable-wrapper",
    );
    expect(wrapper?.dataset.soeditorTableColumnSizing).toBe("auto");

    editor.update(
      () => {
        const table = $getNodeByKey(tableKey);
        if (!$isTableNode(table)) {
          throw new Error("expected TableNode");
        }
        table.setColWidths([100, 140]);
      },
      { discrete: true },
    );
    editor.read(() => undefined);
    await nextTask();
    expect(wrapper?.dataset.soeditorTableColumnSizing).toBe("fixed");

    editor.update(
      () => {
        const table = $getNodeByKey(tableKey);
        if (!$isTableNode(table)) {
          throw new Error("expected TableNode");
        }
        table.setColWidths(undefined);
      },
      { discrete: true },
    );
    editor.read(() => undefined);
    await nextTask();
    expect(wrapper?.dataset.soeditorTableColumnSizing).toBe("auto");
  });
});

async function nextTask(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}
