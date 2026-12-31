import { describe, expect, it } from "vitest";

import {
  composeCanvasDocumentProjection,
  createCanvasProjectionCapabilities,
  type CanvasProjectionUnit,
} from "./document-projection.js";

function unit(
  key: string,
  options: Readonly<{
    readonly readonlyType?: string;
    readonly imeUnsupportedType?: string;
  }> = {},
): CanvasProjectionUnit {
  const readonlyNodeTypes = new Set<string>();
  const imeUnsupportedNodeTypes = new Set<string>();
  if (options.readonlyType !== undefined) {
    readonlyNodeTypes.add(options.readonlyType);
  }
  if (options.imeUnsupportedType !== undefined) {
    imeUnsupportedNodeTypes.add(options.imeUnsupportedType);
  }
  return Object.freeze({
    rootKey: key,
    rootType: "paragraph",
    projection: Object.freeze({
      kind: "block" as const,
      key,
      blockType: "paragraph",
      children: Object.freeze([]),
    }),
    capabilities: createCanvasProjectionCapabilities({
      readonlyNodeTypes,
      imeUnsupportedNodeTypes,
      hasEditable: options.readonlyType === undefined,
      hasTextIme: options.imeUnsupportedType === undefined,
    }),
    readonlyNodeKeys:
      options.readonlyType === undefined
        ? Object.freeze([])
        : Object.freeze([key]),
    imeUnsupportedNodeKeys:
      options.imeUnsupportedType === undefined
        ? Object.freeze([])
        : Object.freeze([key]),
    unsupportedNodes: Object.freeze([]),
  });
}

describe("Canvas document projection", () => {
  it("combines reusable unit capabilities without source-runtime knowledge", () => {
    const projection = composeCanvasDocumentProjection([
      unit("editable"),
      unit("readonly", { readonlyType: "fixture-readonly" }),
      unit("no-ime", { imeUnsupportedType: "fixture-no-ime" }),
    ]);

    expect(projection.children.map((child) => child.key)).toEqual([
      "editable",
      "readonly",
      "no-ime",
    ]);
    expect(projection.capabilities).toEqual({
      editing: "partial",
      ime: "partial",
      readonlyNodeTypes: ["fixture-readonly"],
      imeUnsupportedNodeTypes: ["fixture-no-ime"],
    });
    expect(projection.readonlyNodeKeys).toEqual(["readonly"]);
    expect(projection.imeUnsupportedNodeKeys).toEqual(["no-ime"]);
  });

  it("sorts capability type identities deterministically", () => {
    const capabilities = createCanvasProjectionCapabilities({
      readonlyNodeTypes: new Set(["z", "a"]),
      imeUnsupportedNodeTypes: new Set(["y", "b"]),
      hasEditable: true,
      hasTextIme: true,
    });

    expect(capabilities.readonlyNodeTypes).toEqual(["a", "z"]);
    expect(capabilities.imeUnsupportedNodeTypes).toEqual(["b", "y"]);
  });
});
