import { declarePeerDependency, defineExtension, mergeRegister } from "lexical";

import { CanvasSurfaceExtension } from "@soeditor/surface-canvas/extension";

import { TableExtension } from "../extension.js";
import { TableCellCanvasNodeAdapter } from "./adapters/cell.js";
import { TableRowCanvasNodeAdapter } from "./adapters/row.js";
import { createTableCanvasNodeAdapter } from "./adapters/table.js";
import { registerCanvasTableGridResizeCommand } from "./resize-command.js";
import { registerCanvasTableSelectionCommand } from "./selection-command.js";

type TableResizePluginExtensionType =
  typeof import("../interaction/resize/extension.js").TableResizePluginExtension;
type TableControlsPluginExtensionType =
  typeof import("../interaction/controls/extension.js").TableControlsPluginExtension;

const TABLE_RESIZE_PLUGIN_NAME: TableResizePluginExtensionType["name"] =
  "@soeditor/table/Resize";
const TABLE_CONTROLS_PLUGIN_NAME: TableControlsPluginExtensionType["name"] =
  "@soeditor/table/Controls";

/**
 * Opt-in Canvas projection for the official Lexical Table/Row/Cell nodes.
 *
 * This is the sole adapter owner for all three node types. Optional behavior
 * such as resize is composed through Extension peers rather than competing
 * adapters.
 */
export const TableCanvasPluginExtension = defineExtension({
  name: "@soeditor/table/Canvas",
  dependencies: [TableExtension],
  peerDependencies: [
    declarePeerDependency<typeof CanvasSurfaceExtension>(
      CanvasSurfaceExtension.name,
    ),
    declarePeerDependency<TableResizePluginExtensionType>(
      TABLE_RESIZE_PLUGIN_NAME,
    ),
    declarePeerDependency<TableControlsPluginExtensionType>(
      TABLE_CONTROLS_PLUGIN_NAME,
    ),
  ],
  register(editor, _config, state) {
    const canvas = state.getPeer<typeof CanvasSurfaceExtension>(
      CanvasSurfaceExtension.name,
    );
    if (canvas === undefined) {
      return () => {};
    }

    const tableConfig = state.getDependency(TableExtension).output;
    const resize = state.getPeer<TableResizePluginExtensionType>(
      TABLE_RESIZE_PLUGIN_NAME,
    )?.output;
    const controls = state.getPeer<TableControlsPluginExtensionType>(
      TABLE_CONTROLS_PLUGIN_NAME,
    )?.output;
    return mergeRegister(
      registerCanvasTableSelectionCommand(editor, tableConfig.visibility),
      ...(resize === undefined
        ? []
        : [
            registerCanvasTableGridResizeCommand(
              editor,
              tableConfig.visibility,
            ),
          ]),
      canvas.output.registerNodeAdapter(
        createTableCanvasNodeAdapter(tableConfig, resize, controls),
      ),
      canvas.output.registerNodeAdapter(TableRowCanvasNodeAdapter),
      canvas.output.registerNodeAdapter(TableCellCanvasNodeAdapter),
    );
  },
});
