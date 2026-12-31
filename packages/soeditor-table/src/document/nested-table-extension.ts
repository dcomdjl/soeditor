import {
  TableExtension as LexicalTableExtension,
  type TableConfig as LexicalTableConfig,
} from "@lexical/table";
import { configExtension, defineExtension } from "lexical";

import { TableExtension } from "../extension.js";

/**
 * Opt-in composition that permits creating and pasting tables inside cells.
 *
 * `TableExtension` always remains able to read an existing nested table, and
 * `TableCanvasPluginExtension` can project one independently of this creation
 * policy. Creation stays disabled by default because upstream Lexical marks
 * nested tables experimental. This extension changes only the official
 * Lexical table configuration; it does not introduce another node model or
 * selection implementation.
 */
export const NestedTablePluginExtension = defineExtension({
  name: "@soeditor/table/Nested",
  dependencies: [
    TableExtension,
    configExtension(LexicalTableExtension, {
      hasNestedTables: true,
    } satisfies Partial<LexicalTableConfig>),
  ],
});
