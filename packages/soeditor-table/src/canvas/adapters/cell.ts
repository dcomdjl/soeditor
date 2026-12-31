import { TableCellNode } from "@lexical/table";

import {
  defineCanvasNodeAdapter,
  type CanvasNodeAdapter,
} from "@soeditor/surface-canvas/extension";

export const TableCellCanvasNodeAdapter: CanvasNodeAdapter<TableCellNode> =
  defineCanvasNodeAdapter({
    id: "@soeditor/table/TableCellNode",
    node: TableCellNode,
    editing: "children",
    project(node, context) {
      return context.blockContainer(node);
    },
  });
