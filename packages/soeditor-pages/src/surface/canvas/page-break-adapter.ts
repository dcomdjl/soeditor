import { defineCanvasNodeAdapter } from "@soeditor/surface-canvas/extension";

import { PageBreakNode } from "../../pagination/page-break-node.js";

export const PageBreakCanvasNodeAdapter = defineCanvasNodeAdapter({
  id: "@soeditor/pages/page-break",
  node: PageBreakNode,
  editing: "text",
  project(node) {
    return Object.freeze({
      kind: "line-break" as const,
      key: node.getKey(),
    });
  },
});
