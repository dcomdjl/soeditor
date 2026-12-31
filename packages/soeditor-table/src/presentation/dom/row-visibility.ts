import { DOMRenderExtension, domOverride } from "@lexical/html";
import { TableCellNode, TableRowNode, TableNode } from "@lexical/table";
import {
  configExtension,
  isHTMLElement,
  mergeRegister,
  type LexicalEditor,
  type AnyLexicalExtensionArgument,
} from "lexical";
import { $getTableRowProperties } from "../../document/row-properties.js";
import type { TableVisibilityPolicy } from "../../config/types.js";
import { exportTableBorder, exportTableCellBorder } from "./border-interop.js";

const NAME = "data-soeditor-table-row-name";
const VISIBLE = "data-soeditor-table-row-visible";
const SHOW_HIDDEN = "data-soeditor-table-show-hidden-rows";

function applyRowAttributes(row: TableRowNode, element: HTMLElement) {
  const properties = $getTableRowProperties(row);
  element.setAttribute(NAME, properties.name);
  element.setAttribute(VISIBLE, String(properties.visible));
}

export const TableRowDOMRenderExtension: AnyLexicalExtensionArgument =
  configExtension(DOMRenderExtension, {
    overrides: [
      domOverride([TableNode], {
        $decorateDOM(table, _previous, element) {
          const rows = table.getChildren() as TableRowNode[];
          element.toggleAttribute(
            "data-soeditor-table-all-rows-hidden",
            rows.length > 0 &&
              rows.every((row) => !$getTableRowProperties(row).visible),
          );
        },
        $exportDOM(table, next) {
          const result = next();
          if (isHTMLElement(result.element)) {
            exportTableBorder(table, result.element);
            if (
              table
                .getChildren()
                .every(
                  (row) => !$getTableRowProperties(row as TableRowNode).visible,
                )
            )
              result.element.style.display = "none";
          }
          return result;
        },
      }),
      domOverride([TableCellNode], {
        $exportDOM(cell, next) {
          const result = next();
          if (isHTMLElement(result.element))
            exportTableCellBorder(cell, result.element);
          return result;
        },
      }),
      domOverride([TableRowNode], {
        $decorateDOM(row, _previous, element) {
          applyRowAttributes(row, element);
        },
        $exportDOM(row, next) {
          const result = next();
          if (isHTMLElement(result.element)) {
            applyRowAttributes(row, result.element);
            if (!$getTableRowProperties(row).visible)
              result.element.style.display = "none";
          }
          return result;
        },
      }),
    ],
  });

/** Only a root presentation flag varies with host mode; row attributes are reconciled by Lexical. */
export function registerTableDomRowVisibility(
  editor: LexicalEditor,
  policy: TableVisibilityPolicy,
): () => void {
  const sync = () => {
    editor
      .getRootElement()
      ?.toggleAttribute(SHOW_HIDDEN, policy.showHiddenRows());
  };
  return mergeRegister(
    editor.registerRootListener((root, previous) => {
      previous?.removeAttribute(SHOW_HIDDEN);
      if (root !== null) sync();
    }),
    editor.registerUpdateListener(sync),
    () => editor.getRootElement()?.removeAttribute(SHOW_HIDDEN),
  );
}
