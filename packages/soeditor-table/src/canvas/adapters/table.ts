import { $isTableNode, TableNode } from "@lexical/table";

import {
  defineCanvasNodeAdapter,
  type CanvasBlockGridInteractionStyle,
  type CanvasNodeAdapter,
} from "@soeditor/surface-canvas/extension";

import type { TableRuntimeConfig } from "../../config/types.js";
import { $readTableTopology } from "../../document/live-table-topology.js";
import { createTablePresentationSnapshot } from "../../document/table-presentation-snapshot.js";
import { createTableStructureSnapshot } from "../../document/table-structure-snapshot.js";
import { createTableFragmentationIntent } from "../../fragmentation/intent.js";
import type { TableControlsPlan } from "../../interaction/controls/plan.js";
import type { TableResizePlan } from "../../interaction/resize/plan.js";
import { createTableColumnSizingPlan } from "../../layout/column-sizing.js";
import { compileTableBorderPlan } from "../../presentation/borders.js";
import { compileTableColumnSizingForCanvas } from "../compile-column-sizing.js";
import { compileTableControlsForCanvas } from "../compile-controls.js";
import { compileTableResizeForCanvas } from "../compile-resize.js";
import { SET_CANVAS_TABLE_SELECTION_COMMAND } from "../selection-command.js";
import { createTableGridCells, resolveTableRowHeights } from "./table-grid.js";

/**
 * Project one TableNode from the same structure/presentation snapshot the
 * DOM compiles. Host gates (hidden rows, resize, structure editing) are read
 * per projection; `$refreshTablePresentation` re-projects after they change.
 */
export function createTableCanvasNodeAdapter(
  snapshot: TableRuntimeConfig,
  resize?: TableResizePlan,
  controls?: TableControlsPlan,
): CanvasNodeAdapter<TableNode> {
  const { fragmentation, layout, presentation } = snapshot;

  return defineCanvasNodeAdapter({
    id: "@soeditor/table/TableNode",
    node: TableNode,
    editing: "children",
    project(node, context) {
      const activeResize = resize?.isEnabled() === true ? resize : null;
      const interactionStyle = Object.freeze({
        selectionBackgroundColor: presentation.interaction.selectionTint,
        ...(activeResize === null
          ? {}
          : { resizeGuideColor: activeResize.guide.color }),
      }) satisfies CanvasBlockGridInteractionStyle;
      const logicalStructure = createTableStructureSnapshot(
        $readTableTopology(node),
      );
      const { structure, logicalRowIndices } = createTablePresentationSnapshot(
        logicalStructure,
        snapshot.visibility.showHiddenRows(),
      );
      if (structure.rowCount === 0) {
        return context.blockContainer(node, {
          children: context.projectChildren(node),
          visibility: "hidden",
        });
      }
      const fragmentationIntent = createTableFragmentationIntent(
        structure,
        fragmentation.repeatedHeaderRows,
      );
      const columnSizing = compileTableColumnSizingForCanvas(
        createTableColumnSizingPlan(structure, layout),
      );
      const borders = compileTableBorderPlan(structure, presentation);
      return context.blockGrid(node, {
        children: context.projectChildren(node),
        columnWidths: columnSizing.columnWidths,
        ...(node.getParents().some($isTableNode)
          ? {}
          : { inlineOverflow: "scroll" as const }),
        ...(structure.alignment === "start"
          ? {}
          : { alignment: structure.alignment }),
        ...(columnSizing.columnSizing === undefined
          ? {}
          : { columnSizing: columnSizing.columnSizing }),
        rowHeights: resolveTableRowHeights(structure, snapshot),
        rowFragmentation: fragmentationIntent.rowFragmentation,
        ...(fragmentationIntent.continuationPrefixRows === undefined
          ? {}
          : {
              continuationPrefixRows:
                fragmentationIntent.continuationPrefixRows,
            }),
        cells: createTableGridCells(
          structure,
          snapshot,
          borders,
          fragmentationIntent,
          logicalRowIndices,
        ),
        cellPadding: layout.cellPadding,
        lineHeight: layout.minimumLineHeight,
        borderColor: borders.table.color,
        borderWidth: borders.table.width,
        selectionCommand: SET_CANVAS_TABLE_SELECTION_COMMAND,
        ...(activeResize === null
          ? {}
          : { resize: compileTableResizeForCanvas(activeResize) }),
        ...(controls === undefined || !controls.isStructureEditingEnabled()
          ? {}
          : {
              controls: compileTableControlsForCanvas(
                controls,
                logicalStructure.simpleTable,
              ),
            }),
        interactionStyle,
      });
    },
  });
}
