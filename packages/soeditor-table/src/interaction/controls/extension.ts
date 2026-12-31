import { defineExtension, safeCast } from "lexical";

import { TableExtension } from "../../extension.js";
import { TableEditingPluginExtension } from "../../editing/extension.js";
import { registerTableControlsActionCommand } from "./commands.js";
import {
  createTableControlsPlan,
  DEFAULT_TABLE_CONTROLS_CONFIG,
  type TableControlsConfig,
  type TableControlsPlan,
} from "./plan.js";

export type { TableControlsConfig, TableControlsPlan } from "./plan.js";

/**
 * Optional Surface-neutral table controls. The Extension output is a product
 * plan; DOM and Canvas compile it independently without leaking Surface DTOs
 * back into the interaction owner.
 */
export const TableControlsPluginExtension = defineExtension({
  name: "@soeditor/table/Controls",
  config: safeCast<TableControlsConfig>(DEFAULT_TABLE_CONTROLS_CONFIG),
  dependencies: [TableExtension, TableEditingPluginExtension],
  build(_editor, config, state): TableControlsPlan {
    return createTableControlsPlan(
      config,
      state.getDependency(TableExtension).output.presentation,
      state.getDependency(TableEditingPluginExtension).output,
    );
  },
  register(editor, _config, state) {
    return registerTableControlsActionCommand(
      editor,
      state.getDependency(TableExtension).output.visibility,
    );
  },
});
