import type { CanvasInlinePresentationSource } from "../../extension/canvas-inline-presentation.js";
import { applyCanvasInlinePresentation } from "./inline-presentation.js";
import {
  $getNodeByKey,
  $getRoot,
  $isElementNode,
  $isRootNode,
  $isTextNode,
  type EditorState,
  type ElementNode,
  type LexicalNode,
  type TextNode,
} from "lexical";

import type { UnsupportedNodePolicy } from "../../extension/canvas-surface-extension.js";
import {
  composeCanvasDocumentProjection,
  createCanvasProjectionCapabilities,
  CanvasAdapterProjectionError,
  throwAdapterProjectionError,
} from "@soeditor/render-kernel";
import type {
  CanvasDocumentProjection,
  CanvasProjectionUnit,
  CanvasAtom,
  CanvasBlock,
  CanvasBlockContainer,
  CanvasBlockContainerChild,
  CanvasBlockGrid,
  CanvasBoxStyle,
  CanvasInlineChild,
  CanvasInlineContainer,
  CanvasProjectionNode,
  CanvasTextStyle,
  CanvasTextRun,
} from "@soeditor/render-kernel";
import {
  canvasInlineFormattingFromLexical,
  canvasTextStyleFromLexical,
  UnsupportedCanvasTextStyleError,
} from "../text-style.js";
import {
  validateCapabilityProjection,
  validateEditableProjectionCoverage,
} from "./projection-invariants.js";
import {
  builtInElementIndentBoxStyle,
  isBuiltInIndentableBlockAdapter,
} from "./built-in-adapters.js";
import { snapshotCanvasProjectionNode } from "./projection-node-snapshot.js";
import type {
  AnyCanvasBlockBoxStyleResolver,
  AnyCanvasNodeAdapter,
  CanvasProjectionContext,
} from "./types.js";

export type {
  CanvasDocumentProjection,
  CanvasProjectionUnit,
} from "@soeditor/render-kernel";

export interface CanvasProjectionRegistry {
  getInlinePresentationSources?(): readonly CanvasInlinePresentationSource[];
  getNodeAdapter(nodeType: string): AnyCanvasNodeAdapter | undefined;
  getBlockBoxStyleResolver(
    nodeType: string,
  ): AnyCanvasBlockBoxStyleResolver | undefined;
}

export class UnsupportedCanvasNodeError extends Error {
  readonly nodeType: string;
  readonly nodeKey: string;

  constructor(node: LexicalNode) {
    super(
      `Canvas surface does not support Lexical node type ${node.getType()}`,
    );
    this.name = "UnsupportedCanvasNodeError";
    this.nodeType = node.getType();
    this.nodeKey = node.getKey();
  }
}

export { CanvasAdapterProjectionError } from "@soeditor/render-kernel";

function runCanvasAdapterProjectionBoundary<T>(
  adapterId: string,
  nodeKey: string,
  project: () => T,
): T {
  try {
    return project();
  } catch (cause) {
    if (
      cause instanceof CanvasAdapterProjectionError ||
      cause instanceof UnsupportedCanvasNodeError ||
      cause instanceof UnsupportedCanvasTextStyleError
    ) {
      throw cause;
    }
    throw new CanvasAdapterProjectionError(
      adapterId,
      nodeKey,
      cause instanceof Error ? cause.message : "adapter projection failed",
      undefined,
      cause,
    );
  }
}

function isAdapterNodeInstance(
  node: LexicalNode,
  adapter: AnyCanvasNodeAdapter,
): boolean {
  return node instanceof adapter.node;
}

/** Project one immutable EditorState through the per-editor adapter registry. */
export function projectEditorState(
  editorState: EditorState,
  registry: CanvasProjectionRegistry,
  unsupportedNodePolicy: UnsupportedNodePolicy,
): CanvasDocumentProjection {
  return composeCanvasDocumentProjection(
    projectEditorStateUnits(editorState, registry, unsupportedNodePolicy),
  );
}

/**
 * Project all, or a selected set of, direct Root children in document order.
 * Selection-only updates can therefore reuse every prior unit, while a text
 * mutation only invokes adapters for the containing Root child.
 */
export function projectEditorStateUnits(
  editorState: EditorState,
  registry: CanvasProjectionRegistry,
  unsupportedNodePolicy: UnsupportedNodePolicy,
  rootKeys?: ReadonlySet<string>,
): readonly CanvasProjectionUnit[] {
  return editorState.read(() => {
    const roots =
      rootKeys === undefined
        ? $getRoot().getChildren()
        : [...rootKeys]
            .map((key) => $getNodeByKey(key))
            .filter(
              (node): node is LexicalNode =>
                node !== null && $isRootNode(node.getParent()),
            )
            .sort(
              (left, right) =>
                left.getIndexWithinParent() - right.getIndexWithinParent(),
            );
    return Object.freeze(
      roots.map((node) =>
        projectCanvasNodeUnit(node, registry, unsupportedNodePolicy),
      ),
    );
  });
}

/**
 * Project one independently reusable Lexical subtree. Continuous mode calls
 * this for Root children; document composers call it for the direct
 * children of each declared flow (including named-slot rich-text roots).
 */
export function projectCanvasNodeUnit(
  rootNode: LexicalNode,
  registry: CanvasProjectionRegistry,
  unsupportedNodePolicy: UnsupportedNodePolicy,
): CanvasProjectionUnit {
  const unsupportedNodes: CanvasProjectionUnit["unsupportedNodes"][number][] =
    [];
  const readonlyNodeTypes = new Set<string>();
  const readonlyNodeKeys = new Set<string>();
  const imeUnsupportedNodeTypes = new Set<string>();
  const imeUnsupportedNodeKeys = new Set<string>();
  /** Snapshots produced in this unit; parents reuse them without revalidation. */
  const projected = new Set<CanvasProjectionNode>();
  let hasTextIme = false;
  let hasEditable = false;

  const projectNode = (node: LexicalNode): CanvasProjectionNode => {
    const projection = projectNodeSnapshot(node);
    projected.add(projection);
    return projection;
  };

  const diagnosticPolicy = unsupportedNodePolicy === "readonly-diagnostic";
  // Use one parsed result for context.text() and canonical snapshot validation.
  // Only ordinary text may omit a cosmetic property. Other adapters retain
  // strict validation of every style and source invariant.
  const sourceStyles = diagnosticPolicy
    ? new Map<
        string,
        { style: CanvasTextStyle | undefined; omitted: boolean }
      >()
    : null;
  const readSourceStyle = (node: TextNode) => {
    const parsed = sourceStyles?.get(node.getKey());
    return parsed === undefined
      ? canvasTextStyleFromLexical(node.getFormat(), node.getStyle())
      : parsed.style;
  };

  const placeholder = (
    node: LexicalNode,
    diagnosticCode: string,
    adapterId?: string,
  ): CanvasProjectionNode => {
    const key = node.getKey();
    const nodeType = node.getType();
    const message =
      diagnosticCode === "UNSUPPORTED_CANVAS_NODE"
        ? `Unsupported Canvas node: ${nodeType}`
        : "[Unavailable content]";
    unsupportedNodes.push(
      Object.freeze({
        nodeType,
        nodeKey: key,
        message,
        diagnosticCode,
        recovery: "readonly-placeholder",
        ...(adapterId === undefined ? {} : { adapterId }),
      }),
    );
    readonlyNodeTypes.add(nodeType);
    readonlyNodeKeys.add(key);
    imeUnsupportedNodeTypes.add(nodeType);
    imeUnsupportedNodeKeys.add(key);
    if (adapterId !== undefined) {
      // Keep a failed terminal adapter indivisible, without an activation
      // command, DOM overlay or text copied from the rejected projection.
      return Object.freeze({
        kind: "atom",
        key,
        text: message,
        ownerSelection: "whole",
      });
    }
    return Object.freeze({ kind: "unsupported", key, nodeType, message });
  };

  const projectNodeSnapshot = (node: LexicalNode): CanvasProjectionNode => {
    const adapter = registry.getNodeAdapter(node.getType());
    if (adapter === undefined) {
      if (!diagnosticPolicy) throw new UnsupportedCanvasNodeError(node);
      return placeholder(node, "UNSUPPORTED_CANVAS_NODE");
    }

    const nodeType = node.getType();
    if (!isAdapterNodeInstance(node, adapter)) {
      const expectedClass = adapter.node.name || "<anonymous>";
      const actualClass =
        Reflect.getPrototypeOf(node)?.constructor.name || "<anonymous>";
      throwAdapterProjectionError(
        adapter.id,
        node.getKey(),
        `registered class ${expectedClass} for node type ${nodeType}, but received incompatible class ${actualClass}`,
      );
    }
    return runCanvasAdapterProjectionBoundary(adapter.id, node.getKey(), () => {
      const editingMode =
        adapter.getEditingMode === undefined
          ? adapter.editing
          : adapter.getEditingMode(node);
      if (
        editingMode !== "text" &&
        editingMode !== "atomic" &&
        editingMode !== "children" &&
        editingMode !== "readonly"
      ) {
        throwAdapterProjectionError(
          adapter.id,
          node.getKey(),
          `getEditingMode() returned unknown mode ${String(editingMode)}`,
        );
      }
      if (
        sourceStyles &&
        nodeType === "text" &&
        $isTextNode(node) &&
        node.getMode() === "normal"
      ) {
        const format = node.getFormat();
        const serialized = node.getStyle();
        let omitted = false;
        let style: CanvasTextStyle | undefined;
        try {
          style = canvasTextStyleFromLexical(format, serialized, () => {
            omitted = true;
          });
        } catch {
          // Malformed or potentially concealing CSS cannot authorize a raw
          // text fallback. Never copy the declaration into the diagnostic.
          return placeholder(node, "UNSUPPORTED_CANVAS_TEXT_STYLE");
        }
        sourceStyles.set(node.getKey(), { style, omitted });
        if (omitted) {
          unsupportedNodes.push(
            Object.freeze({
              nodeType,
              nodeKey: node.getKey(),
              recovery: "editable-text",
              diagnosticCode: "UNSUPPORTED_CANVAS_TEXT_STYLE",
              message: "Canvas omitted unsupported text formatting",
            }),
          );
        }
      }
      // Only isolate a terminal adapter's own projection. Never absorb a
      // recursive child error, malformed snapshot or source-coverage failure.
      let raw: CanvasProjectionNode;
      try {
        raw = adapter.project(node, createProjectionContext(node, adapter.id));
      } catch (error) {
        if (!diagnosticPolicy) throw error;
        if (
          (editingMode === "atomic" || editingMode === "readonly") &&
          (!$isElementNode(node) || node.getChildrenSize() === 0)
        ) {
          return placeholder(
            node,
            "INVALID_CANVAS_ADAPTER_PROJECTION",
            adapter.id,
          );
        }
        throw error;
      }
      const adapterProjection = applyCanvasInlinePresentation(
        node,
        raw,
        registry.getInlinePresentationSources?.() ?? [],
      );
      const snapshot = snapshotCanvasProjectionNode(
        adapterProjection,
        adapter.id,
        node.getKey(),
        projected,
        readSourceStyle,
      );
      if (snapshot.key !== node.getKey()) {
        throwAdapterProjectionError(
          adapter.id,
          node.getKey(),
          `returned key ${snapshot.key} instead of the invocation node key`,
          "key",
        );
      }
      validateCapabilityProjection(node, snapshot, adapter, editingMode);
      if (
        $isElementNode(node) &&
        (editingMode === "text" || editingMode === "children")
      ) {
        validateEditableProjectionCoverage(node, snapshot, adapter.id);
      }
      if (
        snapshot.kind !== "text" &&
        $isTextNode(node) &&
        editingMode === "text"
      ) {
        throwAdapterProjectionError(
          adapter.id,
          node.getKey(),
          `declares editable text but did not return a text projection for ${nodeType}`,
          "kind",
        );
      }
      if (editingMode === "readonly") {
        readonlyNodeTypes.add(nodeType);
        readonlyNodeKeys.add(node.getKey());
      }
      if (editingMode === "text") {
        hasTextIme = true;
      } else if (editingMode !== "children") {
        imeUnsupportedNodeTypes.add(nodeType);
        imeUnsupportedNodeKeys.add(node.getKey());
      }
      if (editingMode === "text" || editingMode === "atomic") {
        hasEditable = true;
      }

      return snapshot;
    });
  };

  function createProjectionContext(
    invocationNode: LexicalNode,
    adapterId: string,
  ): CanvasProjectionContext {
    const invocationKey = invocationNode.getKey();
    const assertInvocationNode = (node: LexicalNode, helper: string): void => {
      if (node.getKey() !== invocationKey) {
        throwAdapterProjectionError(
          adapterId,
          invocationKey,
          `${helper} may only project the current adapter invocation node; received ${node.getKey()}`,
        );
      }
    };
    const projectChildren = (
      node: ElementNode,
    ): readonly CanvasProjectionNode[] => {
      assertInvocationNode(node, "context.projectChildren()");
      return Object.freeze(node.getChildren().map(projectNode));
    };

    return {
      projectChildren,

      text(node: TextNode, options = {}): CanvasTextRun {
        assertInvocationNode(node, "context.text()");
        const lexicalStyle = readSourceStyle(node);
        const paintStyle =
          lexicalStyle === undefined && options.paintStyle === undefined
            ? undefined
            : Object.freeze({ ...lexicalStyle, ...options.paintStyle });
        const formattingContext = canvasInlineFormattingFromLexical(
          node.getFormat(),
        );
        return Object.freeze({
          kind: "text",
          key: node.getKey(),
          text: node.getTextContent(),
          format: node.getFormat(),
          style: node.getStyle(),
          ...(sourceStyles?.get(node.getKey())?.omitted
            ? {
                chromeGeometry: "tight" as const,
                chromeStyle: {
                  textLineMarks: [
                    {
                      position: "underline" as const,
                      style: "dashed" as const,
                      count: 1,
                      color: "#b45309",
                    },
                  ],
                },
              }
            : {}),
          ...(paintStyle === undefined ? {} : { paintStyle }),
          ...(formattingContext === undefined ? {} : { formattingContext }),
        });
      },

      // Options are spread as-is: the per-node shape check in the snapshot
      // rejects unknown fields and normalization drops undefined ones.
      inline(node, options = {}): CanvasInlineContainer {
        assertInvocationNode(node, "context.inline()");
        return Object.freeze({
          ...options,
          kind: "inline",
          key: node.getKey(),
          children: (options.children ??
            projectChildren(node)) as readonly CanvasInlineChild[],
        });
      },

      block(node, options = {}): CanvasBlock {
        assertInvocationNode(node, "context.block()");
        const resolver = registry.getBlockBoxStyleResolver(node.getType());
        let resolvedBoxStyle: CanvasBoxStyle | undefined;
        if (resolver !== undefined) {
          if (!(node instanceof resolver.node)) {
            throwAdapterProjectionError(
              adapterId,
              invocationKey,
              `block-box style resolver ${resolver.id} registered class ${resolver.node.name || "<anonymous>"} but received an incompatible node instance`,
            );
          }
          resolvedBoxStyle = resolver.resolve(node);
          if (
            resolvedBoxStyle !== undefined &&
            options.boxStyle !== undefined
          ) {
            throwAdapterProjectionError(
              adapterId,
              invocationKey,
              `block-box style resolver ${resolver.id} conflicts with the adapter-owned box style`,
            );
          }
        } else if (
          options.boxStyle === undefined &&
          isBuiltInIndentableBlockAdapter(adapterId)
        ) {
          resolvedBoxStyle = builtInElementIndentBoxStyle(node);
        }
        return Object.freeze({
          ...options,
          kind: "block",
          key: node.getKey(),
          blockType: options.blockType ?? node.getType(),
          children: (options.children ??
            projectChildren(node)) as CanvasBlock["children"],
          ...(resolvedBoxStyle === undefined
            ? {}
            : { boxStyle: resolvedBoxStyle }),
        });
      },

      blockContainer(node, options = {}): CanvasBlockContainer {
        assertInvocationNode(node, "context.blockContainer()");
        return Object.freeze({
          ...options,
          kind: "block-container",
          key: node.getKey(),
          blockType: options.blockType ?? node.getType(),
          children: (options.children ??
            projectChildren(node)) as readonly CanvasBlockContainerChild[],
        });
      },

      blockGrid(node, options): CanvasBlockGrid {
        assertInvocationNode(node, "context.blockGrid()");
        return Object.freeze({
          ...options,
          kind: "block-grid",
          key: node.getKey(),
          blockType: options.blockType ?? node.getType(),
          children: (options.children ??
            projectChildren(node)) as readonly CanvasBlockContainerChild[],
        }) as CanvasBlockGrid;
      },

      atom(node, options = {}): CanvasAtom {
        assertInvocationNode(node, "context.atom()");
        return Object.freeze({ ...options, kind: "atom", key: node.getKey() });
      },
    };
  }

  const projection = projectNode(rootNode);
  return Object.freeze({
    rootKey: rootNode.getKey(),
    rootType: rootNode.getType(),
    projection,
    capabilities: createCanvasProjectionCapabilities({
      readonlyNodeTypes,
      imeUnsupportedNodeTypes,
      hasTextIme,
      hasEditable,
    }),
    readonlyNodeKeys: Object.freeze([...readonlyNodeKeys]),
    imeUnsupportedNodeKeys: Object.freeze([...imeUnsupportedNodeKeys]),
    unsupportedNodes: Object.freeze(unsupportedNodes),
  });
}
