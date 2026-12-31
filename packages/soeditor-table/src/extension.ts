import { TableExtension as LexicalTableExtension } from "@lexical/table";
import { defineExtension, mergeRegister, safeCast } from "lexical";

import { registerEditorRootCssVariables } from "@soeditor/core/surface";

import {
  DEFAULT_TABLE_CONFIG,
  normalizeTableConfig,
} from "./config/normalize.js";
import type { TableConfig, TableRuntimeConfig } from "./config/types.js";
import { registerTableDomColumnSizing } from "./presentation/dom/column-sizing.js";
import { registerTableDomBorders } from "./presentation/dom/borders.js";
import { registerTablePresentationGate } from "./presentation/refresh.js";
import { compileTableDomCssVariables } from "./presentation/dom/css.js";
import { createTableDomTheme } from "./presentation/dom/theme.js";
import { registerTableRowPropertiesValidation } from "./document/row-properties.js";
import { registerTableRowVisibilitySelection } from "./editing/row-visibility.js";
import {
  TableRowDOMRenderExtension,
  registerTableDomRowVisibility,
} from "./presentation/dom/row-visibility.js";
import {
  TableDOMImportExtension,
  tableLegacyDOMConversions,
} from "./presentation/dom/html-import.js";

export type { TableConfig, TableRuntimeConfig } from "./config/types.js";

/**
 * Base Table capability: official Lexical nodes/runtime plus one normalized,
 * immutable domain configuration shared by DOM and optional product adapters.
 */
export const TableExtension = defineExtension({
  name: "@soeditor/table",
  config: safeCast<TableConfig>(DEFAULT_TABLE_CONFIG),
  dependencies: [
    LexicalTableExtension,
    TableRowDOMRenderExtension,
    TableDOMImportExtension,
  ],
  html: { import: tableLegacyDOMConversions },
  theme: createTableDomTheme(),
  build(_editor, config): TableRuntimeConfig {
    return normalizeTableConfig(config);
  },
  register(editor, config, state) {
    const output = state.getOutput();
    return mergeRegister(
      registerTableRowPropertiesValidation(editor),
      registerTableRowVisibilitySelection(editor, output.visibility),
      registerTableDomRowVisibility(editor, output.visibility),
      registerEditorRootCssVariables(
        editor,
        compileTableDomCssVariables(output),
      ),
      registerTableDomColumnSizing(editor, output.layout),
      registerTableDomBorders(editor, output),
      // Validated in build; an absent gate never changes.
      config.showHiddenRows === undefined
        ? () => {}
        : registerTablePresentationGate(editor, config.showHiddenRows),
    );
  },
});
