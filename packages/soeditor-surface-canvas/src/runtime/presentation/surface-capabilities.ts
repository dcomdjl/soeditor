import type { CanvasSurfaceCapabilities } from "../../types.js";
import {
  getCanvasFlowLayout,
  type CanvasFlowArtifact,
} from "@soeditor/render-kernel";

const EMPTY_NODE_TYPES = Object.freeze([] as string[]);
const UNAVAILABLE_CANVAS_SURFACE_CAPABILITIES = Object.freeze({
  semanticAccessibility: "unsupported-use-dom-surface" as const,
  editing: "readonly" as const,
  ime: "unsupported" as const,
  imePlatformValidation: "unverified" as const,
  unsupportedNodeTypes: EMPTY_NODE_TYPES,
  readonlyNodeTypes: EMPTY_NODE_TYPES,
  imeUnsupportedNodeTypes: EMPTY_NODE_TYPES,
}) satisfies CanvasSurfaceCapabilities;

/**
 * Map accepted formal flow capabilities to the public Surface contract.
 *
 * `ime` describes only whether the accepted scene can map composition text
 * through source-backed visual ranges. It never certifies a browser, OS, input
 * method, clipboard implementation, or assistive-technology combination.
 */
export function deriveCanvasSurfaceCapabilities(
  flows: readonly CanvasFlowArtifact[],
  editorEditable: boolean,
): CanvasSurfaceCapabilities {
  const unsupportedNodeTypes = new Set<string>();
  const readonlyNodeTypes = new Set<string>();
  const imeUnsupportedNodeTypes = new Set<string>();
  let hasEditable = false;
  let hasReadonly = false;
  let hasTextIme = false;
  let sawCapabilities = false;

  for (const flow of flows) {
    const layout = getCanvasFlowLayout(flow);
    for (const unsupported of layout.unsupportedNodes ?? []) {
      if (unsupported.recovery !== "editable-text")
        unsupportedNodeTypes.add(unsupported.nodeType);
    }
    const value = layout.capabilities;
    if (value === undefined) {
      continue;
    }
    sawCapabilities = true;
    hasEditable ||= value.editing !== "readonly";
    hasReadonly ||= value.editing !== "editable";
    hasTextIme ||= value.ime !== "unsupported";
    value.readonlyNodeTypes.forEach((type) => readonlyNodeTypes.add(type));
    value.imeUnsupportedNodeTypes.forEach((type) =>
      imeUnsupportedNodeTypes.add(type),
    );
  }

  const editing = !sawCapabilities
    ? ("editable" as const)
    : !hasEditable
      ? ("readonly" as const)
      : hasReadonly
        ? ("partial" as const)
        : ("editable" as const);
  const ime = !hasTextIme
    ? ("unsupported" as const)
    : imeUnsupportedNodeTypes.size === 0
      ? ("text" as const)
      : ("partial" as const);

  return Object.freeze({
    semanticAccessibility: "unsupported-use-dom-surface",
    editing: !editorEditable || editing === "readonly" ? "readonly" : editing,
    ime: editorEditable ? ime : "unsupported",
    imePlatformValidation: "unverified",
    unsupportedNodeTypes: Object.freeze([...unsupportedNodeTypes]),
    readonlyNodeTypes: Object.freeze([...readonlyNodeTypes]),
    imeUnsupportedNodeTypes: Object.freeze([...imeUnsupportedNodeTypes]),
  });
}

export function unavailableCanvasSurfaceCapabilities(): CanvasSurfaceCapabilities {
  return UNAVAILABLE_CANVAS_SURFACE_CAPABILITIES;
}
