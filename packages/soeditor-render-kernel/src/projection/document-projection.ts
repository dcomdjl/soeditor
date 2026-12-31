import type {
  CanvasProjectionCapabilities,
  CanvasProjectionNode,
} from "./types.js";

export interface CanvasProjectionDiagnostic {
  readonly nodeType: string;
  readonly nodeKey: string;
  readonly message: string;
  /** Only source-preserving recovery may remain editable. */
  readonly recovery?: "editable-text" | "readonly-placeholder";
  readonly diagnosticCode?: string;
  readonly adapterId?: string;
}

/**
 * One independently reusable, source-opaque projection unit.
 *
 * Surface runtimes may derive these units from any document source, but once
 * created they are plain render data owned by the Render Kernel contract.
 */
export interface CanvasProjectionUnit {
  readonly rootKey: string;
  readonly rootType: string;
  readonly projection: CanvasProjectionNode;
  readonly capabilities: CanvasProjectionCapabilities;
  readonly readonlyNodeKeys: readonly string[];
  readonly imeUnsupportedNodeKeys: readonly string[];
  readonly unsupportedNodes: readonly CanvasProjectionDiagnostic[];
}

/** Combined immutable projection summary for one logical render flow. */
export interface CanvasDocumentProjection {
  readonly children: readonly CanvasProjectionNode[];
  readonly capabilities: CanvasProjectionCapabilities;
  readonly readonlyNodeKeys: readonly string[];
  readonly imeUnsupportedNodeKeys: readonly string[];
  readonly unsupportedNodes: readonly CanvasProjectionDiagnostic[];
}

/** Compile product-neutral edit/IME capabilities from one projection scope. */
export function createCanvasProjectionCapabilities(input: {
  readonly readonlyNodeTypes: ReadonlySet<string>;
  readonly imeUnsupportedNodeTypes: ReadonlySet<string>;
  readonly hasTextIme: boolean;
  readonly hasEditable: boolean;
}): CanvasProjectionCapabilities {
  return Object.freeze({
    editing:
      input.readonlyNodeTypes.size === 0
        ? ("editable" as const)
        : input.hasEditable
          ? ("partial" as const)
          : ("readonly" as const),
    ime:
      input.imeUnsupportedNodeTypes.size === 0
        ? ("text" as const)
        : input.hasTextIme
          ? ("partial" as const)
          : ("unsupported" as const),
    readonlyNodeTypes: Object.freeze([...input.readonlyNodeTypes].sort()),
    imeUnsupportedNodeTypes: Object.freeze(
      [...input.imeUnsupportedNodeTypes].sort(),
    ),
  });
}

/** Combine already validated projection units without touching a live source. */
export function composeCanvasDocumentProjection(
  units: readonly CanvasProjectionUnit[],
): CanvasDocumentProjection {
  const readonlyNodeTypes = new Set<string>();
  const imeUnsupportedNodeTypes = new Set<string>();
  const readonlyNodeKeys: string[] = [];
  const imeUnsupportedNodeKeys: string[] = [];
  const unsupportedNodes: CanvasProjectionDiagnostic[] = [];
  let hasTextIme = false;
  let hasEditable = false;

  for (const unit of units) {
    unit.capabilities.readonlyNodeTypes.forEach((type) =>
      readonlyNodeTypes.add(type),
    );
    unit.capabilities.imeUnsupportedNodeTypes.forEach((type) =>
      imeUnsupportedNodeTypes.add(type),
    );
    hasTextIme ||= unit.capabilities.ime !== "unsupported";
    hasEditable ||= unit.capabilities.editing !== "readonly";
    readonlyNodeKeys.push(...unit.readonlyNodeKeys);
    imeUnsupportedNodeKeys.push(...unit.imeUnsupportedNodeKeys);
    unsupportedNodes.push(...unit.unsupportedNodes);
  }

  return Object.freeze({
    children: Object.freeze(units.map((unit) => unit.projection)),
    capabilities: createCanvasProjectionCapabilities({
      readonlyNodeTypes,
      imeUnsupportedNodeTypes,
      hasTextIme,
      hasEditable,
    }),
    readonlyNodeKeys: Object.freeze(readonlyNodeKeys),
    imeUnsupportedNodeKeys: Object.freeze(imeUnsupportedNodeKeys),
    unsupportedNodes: Object.freeze(unsupportedNodes),
  });
}
