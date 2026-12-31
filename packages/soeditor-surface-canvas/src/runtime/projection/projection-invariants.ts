import { $isElementNode, type ElementNode, type LexicalNode } from "lexical";

import { throwAdapterProjectionError } from "@soeditor/render-kernel";
import type {
  CanvasBlock,
  CanvasBlockContainer,
  CanvasBlockGrid,
  CanvasInlineContainer,
  CanvasProjectionNode,
} from "@soeditor/render-kernel";
import type { AnyCanvasNodeAdapter } from "./types.js";

/** Validate that an adapter's declared editing capability matches its output. */
export function validateCapabilityProjection(
  node: LexicalNode,
  projection: CanvasProjectionNode,
  adapter: AnyCanvasNodeAdapter,
  editingMode: "text" | "atomic" | "children" | "readonly",
): void {
  switch (editingMode) {
    case "text":
      if (projection.kind === "atom" || projection.kind === "unsupported") {
        throwAdapterProjectionError(
          adapter.id,
          node.getKey(),
          `editing "text" cannot return a ${projection.kind} projection`,
        );
      }
      return;
    case "atomic":
      if (projection.kind !== "atom") {
        throwAdapterProjectionError(
          adapter.id,
          node.getKey(),
          'editing "atomic" requires an opaque atom projection',
        );
      }
      return;
    case "children":
      if (!$isElementNode(node)) {
        throwAdapterProjectionError(
          adapter.id,
          node.getKey(),
          'editing "children" is only valid for an ElementNode owner',
        );
      }
      if (
        projection.kind !== "inline" &&
        projection.kind !== "block" &&
        projection.kind !== "block-container" &&
        projection.kind !== "block-grid"
      ) {
        throwAdapterProjectionError(
          adapter.id,
          node.getKey(),
          `editing "children" requires a recursive container projection; received ${projection.kind}`,
        );
      }
      return;
    case "readonly":
      return;
    default:
      throwAdapterProjectionError(
        adapter.id,
        node.getKey(),
        `unknown editing mode ${String(editingMode)}`,
      );
  }
}

/** Editable containers must preserve terminal sources exactly once and in order. */
export function validateEditableProjectionCoverage(
  owner: ElementNode,
  projection: CanvasProjectionNode,
  adapterId: string,
): void {
  const opaqueSourceKeys = new Set<string>();
  visitProjection(projection, (candidate) => {
    if (candidate.kind === "atom" || candidate.kind === "unsupported") {
      opaqueSourceKeys.add(candidate.key);
    }
  });
  const expected = collectSourceTerminalKeys(owner, opaqueSourceKeys);
  const expectedKeys = new Set(expected);
  const actual: string[] = [];
  visitProjection(projection, (candidate) => {
    if (expectedKeys.has(candidate.key) && isTerminalProjection(candidate)) {
      actual.push(candidate.key);
    }
  });
  if (
    expected.length !== actual.length ||
    expected.some((key, index) => actual[index] !== key)
  ) {
    throwAdapterProjectionError(
      adapterId,
      owner.getKey(),
      "editable Element projections must preserve every terminal source node exactly once and in document order",
    );
  }
}

/** Whether `node` belongs to `owner`, including identity. */
export function isNodeWithin(node: LexicalNode, owner: LexicalNode): boolean {
  let current: LexicalNode | null = node;
  while (current !== null) {
    if (current.getKey() === owner.getKey()) {
      return true;
    }
    current = current.getParent();
  }
  return false;
}

function isTerminalProjection(projection: CanvasProjectionNode): boolean {
  return !hasProjectionChildren(projection) || projection.children.length === 0;
}

function collectSourceTerminalKeys(
  owner: ElementNode,
  opaqueSourceKeys: ReadonlySet<string>,
): readonly string[] {
  const keys: string[] = [];
  const visit = (node: LexicalNode): void => {
    if (opaqueSourceKeys.has(node.getKey())) {
      keys.push(node.getKey());
      return;
    }
    if ($isElementNode(node) && node.getChildrenSize() > 0) {
      node.getChildren().forEach(visit);
      return;
    }
    keys.push(node.getKey());
  };
  owner.getChildren().forEach(visit);
  return keys;
}

function visitProjection(
  projection: CanvasProjectionNode,
  visitor: (projection: CanvasProjectionNode) => void,
): void {
  visitor(projection);
  if (hasProjectionChildren(projection)) {
    projection.children.forEach((child) => visitProjection(child, visitor));
  }
}

function hasProjectionChildren(
  projection: CanvasProjectionNode,
): projection is
  CanvasInlineContainer | CanvasBlock | CanvasBlockContainer | CanvasBlockGrid {
  return (
    projection.kind === "inline" ||
    projection.kind === "block" ||
    projection.kind === "block-container" ||
    projection.kind === "block-grid"
  );
}
