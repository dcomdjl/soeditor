import {
  configExtension,
  defineExtension,
  type AnyLexicalExtension,
} from "lexical";

import { TableCanvasPluginExtension } from "../canvas/extension.js";
import { TableExtension, type TableConfig } from "../extension.js";
import { TableEditingPluginExtension } from "../plugins/editing/index.js";
import { NestedTablePluginExtension } from "../plugins/nested/index.js";
import { TableResizePluginExtension } from "../plugins/resize/index.js";

/** Explicit current plugin graph used by behavior regression tests. */
export const TableFullTestExtension = defineExtension({
  name: "@soeditor/table/tests/Full",
  dependencies: [
    TableCanvasPluginExtension,
    TableEditingPluginExtension,
    TableResizePluginExtension,
  ],
});

export const NestedTableFullTestExtension = defineExtension({
  name: "@soeditor/table/tests/NestedFull",
  dependencies: [TableFullTestExtension, NestedTablePluginExtension],
});

export function configureTableFullTestExtension(
  config: Readonly<Partial<TableConfig>>,
): AnyLexicalExtension {
  return defineExtension({
    name: "@soeditor/table/tests/ConfiguredFull",
    dependencies: [
      configExtension(TableExtension, config),
      TableFullTestExtension,
    ],
  });
}
