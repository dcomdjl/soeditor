import { describe, expect, it } from "vitest";

import { createCanvasFlowArtifact, stackBlocks } from "@soeditor/render-kernel";
import type { CanvasProjectionCapabilities } from "@soeditor/render-kernel";
import { createDeterministicLayoutOptions } from "../layout/layout.test-support.js";
import {
  deriveCanvasSurfaceCapabilities,
  unavailableCanvasSurfaceCapabilities,
} from "./surface-capabilities.js";

const layoutOptions = createDeterministicLayoutOptions({
  contentWidth: 100,
  padding: 0,
  lineHeight: 20,
});

function flow(
  capabilities?: CanvasProjectionCapabilities,
  unsupportedNodeTypes: readonly string[] = [],
) {
  const baseLayout = stackBlocks([], layoutOptions);
  const layout = Object.freeze({
    ...baseLayout,
    ...(capabilities === undefined ? {} : { capabilities }),
    unsupportedNodes: Object.freeze(
      unsupportedNodeTypes.map((nodeType, index) =>
        Object.freeze({
          nodeType,
          nodeKey: `fixture:${index.toString()}`,
          message: `Unsupported ${nodeType}`,
        }),
      ),
    ),
  });
  return createCanvasFlowArtifact({
    id: "fixture-flow",
    storyId: "fixture-story",
    source: Object.freeze({
      rootKey: "root",
      units: Object.freeze([]),
    }),
    dependencies: Object.freeze({
      sourceNodeKeys: new Set<string>(),
      objectKeys: new Set<string>(),
      unitKeyByObjectKey: new Map<string, string>(),
    }),
    layout,
    visualExtents: Object.freeze({
      bounds: Object.freeze({
        x: 0,
        y: 0,
        width: layout.width,
        height: layout.height,
      }),
    }),
  });
}

describe("Canvas public Surface capabilities", () => {
  it("returns one frozen unavailable capability snapshot", () => {
    const first = unavailableCanvasSurfaceCapabilities();
    const second = unavailableCanvasSurfaceCapabilities();

    expect(first).toBe(second);
    expect(first).toEqual({
      semanticAccessibility: "unsupported-use-dom-surface",
      editing: "readonly",
      ime: "unsupported",
      imePlatformValidation: "unverified",
      unsupportedNodeTypes: [],
      readonlyNodeTypes: [],
      imeUnsupportedNodeTypes: [],
    });
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.readonlyNodeTypes)).toBe(true);
  });

  it("aggregates accepted formal flows into one immutable public snapshot", () => {
    const capabilities = deriveCanvasSurfaceCapabilities(
      [
        flow(
          {
            editing: "editable",
            ime: "text",
            readonlyNodeTypes: [],
            imeUnsupportedNodeTypes: [],
          },
          ["fixture/unsupported", "fixture/shared"],
        ),
        flow(
          {
            editing: "readonly",
            ime: "unsupported",
            readonlyNodeTypes: ["fixture/locked", "fixture/shared"],
            imeUnsupportedNodeTypes: ["fixture/locked"],
          },
          ["fixture/unsupported"],
        ),
      ],
      true,
    );

    expect(capabilities).toEqual({
      semanticAccessibility: "unsupported-use-dom-surface",
      editing: "partial",
      ime: "partial",
      imePlatformValidation: "unverified",
      unsupportedNodeTypes: ["fixture/unsupported", "fixture/shared"],
      readonlyNodeTypes: ["fixture/locked", "fixture/shared"],
      imeUnsupportedNodeTypes: ["fixture/locked"],
    });
    expect(Object.isFrozen(capabilities)).toBe(true);
    expect(Object.isFrozen(capabilities.unsupportedNodeTypes)).toBe(true);
    expect(Object.isFrozen(capabilities.readonlyNodeTypes)).toBe(true);
    expect(Object.isFrozen(capabilities.imeUnsupportedNodeTypes)).toBe(true);
  });

  it("keeps composition mapping separate from platform certification", () => {
    const capabilities = deriveCanvasSurfaceCapabilities(
      [
        flow({
          editing: "editable",
          ime: "text",
          readonlyNodeTypes: [],
          imeUnsupportedNodeTypes: [],
        }),
      ],
      true,
    );

    expect(capabilities.ime).toBe("text");
    expect(capabilities.imePlatformValidation).toBe("unverified");
  });

  it("merges editor readonly authority without discarding flow diagnostics", () => {
    const capabilities = deriveCanvasSurfaceCapabilities(
      [
        flow(
          {
            editing: "partial",
            ime: "partial",
            readonlyNodeTypes: ["fixture/locked"],
            imeUnsupportedNodeTypes: ["fixture/locked"],
          },
          ["fixture/unsupported"],
        ),
      ],
      false,
    );

    expect(capabilities).toEqual({
      semanticAccessibility: "unsupported-use-dom-surface",
      editing: "readonly",
      ime: "unsupported",
      imePlatformValidation: "unverified",
      unsupportedNodeTypes: ["fixture/unsupported"],
      readonlyNodeTypes: ["fixture/locked"],
      imeUnsupportedNodeTypes: ["fixture/locked"],
    });
  });

  it("preserves the empty-flow default used before a formal layout is capable", () => {
    expect(deriveCanvasSurfaceCapabilities([], true)).toEqual({
      semanticAccessibility: "unsupported-use-dom-surface",
      editing: "editable",
      ime: "unsupported",
      imePlatformValidation: "unverified",
      unsupportedNodeTypes: [],
      readonlyNodeTypes: [],
      imeUnsupportedNodeTypes: [],
    });
  });
});
