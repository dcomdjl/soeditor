import { DOMImportExtension, defineImportRule, sel } from "@lexical/html";
import {
  $isTableCellNode,
  $isTableNode,
  $isTableRowNode,
  TableCellNode,
  TableNode,
  TableRowNode,
} from "@lexical/table";
import {
  configExtension,
  type DOMConversionMap,
  type LexicalNode,
} from "lexical";

import { $setTableRowProperties } from "../../document/row-properties.js";
import { importTableBorder, importTableCellBorder } from "./border-interop.js";

type TableHtmlTag = "table" | "td" | "th" | "tr";

/** Table-owned HTML attributes, applied after the official node conversion. */
const TABLE_HTML_IMPORT_RULES: readonly Readonly<{
  readonly name: string;
  readonly tags: readonly TableHtmlTag[];
  readonly $apply: (node: LexicalNode, element: HTMLElement) => void;
}>[] = [
  {
    name: "@soeditor/table/border-table",
    tags: ["table"],
    $apply: (node, element) => {
      if ($isTableNode(node)) importTableBorder(node, element);
    },
  },
  {
    name: "@soeditor/table/border-cell",
    tags: ["td", "th"],
    $apply: (node, element) => {
      if ($isTableCellNode(node)) importTableCellBorder(node, element);
    },
  },
  {
    name: "@soeditor/table/row-properties",
    tags: ["tr"],
    $apply: (node, element) => {
      if ($isTableRowNode(node)) importRowProperties(node, element);
    },
  },
];

function importRowProperties(row: TableRowNode, element: HTMLElement) {
  const visible = element.getAttribute("data-soeditor-table-row-visible");
  if (visible !== null && visible !== "true" && visible !== "false")
    throw new TypeError("Invalid table row visibility attribute");
  $setTableRowProperties(row, {
    name: element.getAttribute("data-soeditor-table-row-name") ?? "",
    visible: visible !== "false",
  });
}

export const TableDOMImportExtension = configExtension(DOMImportExtension, {
  rules: TABLE_HTML_IMPORT_RULES.map((rule) =>
    defineImportRule({
      name: rule.name,
      match: sel.tag(...rule.tags),
      $import(_context, element, next) {
        const nodes = next();
        for (const node of nodes) rule.$apply(node, element);
        return nodes;
      },
    }),
  ),
});

/** Official conversions are resolved per call; node statics are lazy. */
const officialConversion = (tag: TableHtmlTag) =>
  (tag === "table" ? TableNode : tag === "tr" ? TableRowNode : TableCellNode)
    .importDOM!()![tag]!;

/**
 * The same rules for Lexical's legacy `importDOM` path. This is a current
 * dependency seam, not a second protocol: `@lexical/clipboard`'s default
 * HTML paste still runs `$generateNodesFromDOM`, and dropping the rules
 * there would reveal hidden rows from pasted HTML. Delete once the editor
 * pastes through `ClipboardDOMImportExtension`.
 */
export const tableLegacyDOMConversions: DOMConversionMap = Object.fromEntries(
  TABLE_HTML_IMPORT_RULES.flatMap((rule) =>
    rule.tags.map((tag) => [
      tag,
      (element: HTMLElement) => {
        const output = officialConversion(tag)(element);
        if (output === null) return null;
        return {
          ...output,
          priority: 1 as const,
          conversion(node: HTMLElement) {
            const result = output.conversion(node);
            if (result !== null)
              for (const value of [result.node].flat())
                if (value != null) rule.$apply(value, node);
            return result;
          },
        };
      },
    ]),
  ),
);
