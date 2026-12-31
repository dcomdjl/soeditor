import { TableRowNode } from "@lexical/table";

import {
  defineCanvasNodeAdapter,
  type CanvasNodeAdapter,
} from "@soeditor/surface-canvas/extension";

export const TableRowCanvasNodeAdapter: CanvasNodeAdapter<TableRowNode> =
  defineCanvasNodeAdapter({
    id: "@soeditor/table/TableRowNode",
    node: TableRowNode,
    editing: "children",
    project(node, context) {
      return context.blockContainer(node);
    },
  });
