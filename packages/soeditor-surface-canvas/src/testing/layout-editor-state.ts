import type { EditorState } from "lexical";

import type { UnsupportedNodePolicy } from "../extension/canvas-surface-extension.js";
import {
  composeCanvasFlowLayout,
  layoutCanvasProjectionUnit,
  type FlowLayoutArtifact,
  type LayoutOptions,
} from "@soeditor/render-kernel";
import { BUILT_IN_CANVAS_NODE_ADAPTERS } from "../runtime/projection/built-in-adapters.js";
import {
  projectEditorStateUnits,
  type CanvasProjectionRegistry,
} from "../runtime/projection/project-editor-state.js";

export interface LayoutProjectionOptions {
  readonly registry?: CanvasProjectionRegistry;
  readonly unsupportedNodePolicy?: UnsupportedNodePolicy;
}

const builtInAdapterMap = new Map(
  BUILT_IN_CANVAS_NODE_ADAPTERS.map((adapter) => [
    adapter.node.getType(),
    adapter,
  ]),
);

const builtInRegistry: CanvasProjectionRegistry = {
  getNodeAdapter(nodeType) {
    return builtInAdapterMap.get(nodeType) as
      ReturnType<CanvasProjectionRegistry["getNodeAdapter"]> | undefined;
  },
  getBlockBoxStyleResolver() {
    return undefined;
  },
};

/**
 * Test-only live-state bridge. Production Canvas layout enters through the
 * document FlowEngine; this helper lets tests compile an arbitrary EditorState
 * without introducing a second runtime layout path.
 */
export function layoutEditorState(
  editorState: EditorState,
  options: LayoutOptions,
  projectionOptions: LayoutProjectionOptions = {},
): FlowLayoutArtifact {
  const registry = projectionOptions.registry ?? builtInRegistry;
  const unsupportedNodePolicy =
    projectionOptions.unsupportedNodePolicy ?? "error";
  const units = projectEditorStateUnits(
    editorState,
    registry,
    unsupportedNodePolicy,
  ).map((unit) => layoutCanvasProjectionUnit(unit, options));
  return composeCanvasFlowLayout(units, options);
}
