import { CANVAS_PROJECTION_NODE_KEYS } from "./projection-schema.js";
import type {
  CanvasBlock,
  CanvasBlockContainer,
  CanvasBlockGrid,
  CanvasInlineContainer,
  CanvasProjectionNode,
} from "./types.js";

/** Structured fail-closed boundary for an invalid product adapter DTO. */
export class CanvasAdapterProjectionError extends Error {
  readonly code = "INVALID_CANVAS_ADAPTER_PROJECTION";
  readonly adapterId: string;
  readonly nodeKey: string;
  readonly property: string | undefined;

  constructor(
    adapterId: string,
    nodeKey: string,
    message: string,
    property?: string,
    cause?: unknown,
  ) {
    super(
      `Canvas adapter ${adapterId} returned an invalid projection for ${nodeKey}: ${message}`,
      { cause },
    );
    this.name = "CanvasAdapterProjectionError";
    this.adapterId = adapterId;
    this.nodeKey = nodeKey;
    this.property = property;
  }
}

/**
 * Validate one opaque Surface command token without cloning it.
 * Command identity remains Surface-owned and crosses the render boundary
 * unchanged after structural validation.
 */
export function validateCanvasCommandToken(
  command: unknown,
  label: string,
  adapterId: string,
  sourceKey: string,
): void {
  if (
    typeof command !== "object" ||
    command === null ||
    Array.isArray(command)
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `${label} must be a Canvas command token`,
    );
  }
  validateStyleKeys(command, ["type"], label, adapterId, sourceKey);
  const type = (command as { readonly type?: unknown }).type;
  if (type !== undefined && typeof type !== "string") {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `${label} must be a Canvas command token`,
    );
  }
}

/** Recursion guard for adapter-built projection objects. */
const MAX_PROJECTION_DEPTH = 256;

/**
 * The single structural check for one adapter-built projection node: exact
 * schema keys, a non-empty source key and a children array. Field values are
 * validated while the node is normalized into its snapshot.
 */
export function validateCanvasProjectionNodeShape(
  node: CanvasProjectionNode,
  path: string,
  depth: number,
  adapterId: string,
  ownerKey: string,
): void {
  if (typeof node !== "object" || node === null || Array.isArray(node)) {
    throwAdapterProjectionError(
      adapterId,
      ownerKey,
      `${path} must be a projection object`,
      "projection",
    );
  }
  if (depth > MAX_PROJECTION_DEPTH) {
    throwAdapterProjectionError(
      adapterId,
      ownerKey,
      `${path} exceeds the maximum projection depth ${MAX_PROJECTION_DEPTH}`,
      "projection",
    );
  }
  const allowed = Object.prototype.hasOwnProperty.call(
    CANVAS_PROJECTION_NODE_KEYS,
    node.kind,
  )
    ? CANVAS_PROJECTION_NODE_KEYS[node.kind]
    : undefined;
  if (allowed === undefined) {
    throwAdapterProjectionError(
      adapterId,
      ownerKey,
      `${path} has unknown kind ${String(node.kind)}`,
      "kind",
    );
  }
  validatePlainProjectionRecord(node, path, adapterId, ownerKey);
  validateStyleKeys(node, allowed, path, adapterId, ownerKey);
  if (typeof node.key !== "string" || node.key.length === 0) {
    throwAdapterProjectionError(
      adapterId,
      ownerKey,
      `${path}.key must be a non-empty string`,
      "key",
    );
  }
  if (hasCanvasProjectionChildren(node) && !Array.isArray(node.children)) {
    throwAdapterProjectionError(
      adapterId,
      ownerKey,
      `${path}.children must be an array`,
      "children",
    );
  }
}

export function hasCanvasProjectionChildren(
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

function isBlockProjection(
  projection: CanvasProjectionNode,
): projection is CanvasBlock | CanvasBlockContainer | CanvasBlockGrid {
  return (
    projection.kind === "block" ||
    projection.kind === "block-container" ||
    projection.kind === "block-grid"
  );
}

/** Parent/child kind nesting accepted by flow layout. */
export function validateProjectionChildKind(
  parent: CanvasProjectionNode,
  child: CanvasProjectionNode,
  childIndex: number,
  adapterId: string,
  ownerKey: string,
): void {
  if (parent.kind === "inline" && isBlockProjection(child)) {
    throwAdapterProjectionError(
      adapterId,
      ownerKey,
      `inline projection ${parent.key} cannot contain ${child.kind} child ${child.key}`,
    );
  }
  if (
    (parent.kind === "block-grid" ||
      (parent.kind === "block-container" && child.kind !== "atom")) &&
    !isBlockProjection(child)
  ) {
    throwAdapterProjectionError(
      adapterId,
      ownerKey,
      `${parent.kind} projection ${parent.key} may only contain block children; received ${child.kind} child ${child.key}`,
    );
  }
  if (
    parent.kind === "block" &&
    !isBlockProjection(child) &&
    parent.children
      .slice(0, childIndex)
      .some((candidate) => isBlockProjection(candidate))
  ) {
    throwAdapterProjectionError(
      adapterId,
      ownerKey,
      `block projection ${parent.key} cannot place inline child ${child.key} after nested block content`,
    );
  }
}

export function validateStyleKeys(
  style: object,
  allowedKeys: readonly string[],
  label: string,
  adapterId: string,
  sourceKey: string,
): void {
  const allowed = new Set(allowedKeys);
  const unsupported = Object.keys(style).filter((key) => !allowed.has(key));
  if (unsupported.length > 0) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `${label} has unsupported properties: ${unsupported.join(", ")}`,
    );
  }
}

export function validatePlainProjectionRecord(
  value: object,
  label: string,
  adapterId: string,
  sourceKey: string,
): void {
  const prototype = Object.getPrototypeOf(value);
  const invalidDescriptor = Reflect.ownKeys(value).some((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return (
      typeof key !== "string" ||
      descriptor === undefined ||
      !("value" in descriptor) ||
      !descriptor.enumerable
    );
  });
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    invalidDescriptor
  ) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `${label} must be a plain enumerable data-only object without accessors`,
    );
  }
}

export function validateSingleLineText(
  value: unknown,
  label: string,
  adapterId: string,
  sourceKey: string,
): void {
  if (typeof value !== "string" || /[\r\n]/u.test(value)) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `${label} must be a string without hard line breaks`,
    );
  }
}

export function validateOptionalNonNegativeFinite(
  value: number | undefined,
  label: string,
  adapterId: string,
  sourceKey: string,
): void {
  if (value !== undefined && (!Number.isFinite(value) || value < 0)) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      `${label} must be a non-negative finite number`,
    );
  }
}

export function throwAdapterProjectionError(
  adapterId: string,
  sourceKey: string,
  message: string,
  property?: string,
): never {
  throw new CanvasAdapterProjectionError(
    adapterId,
    sourceKey,
    message,
    property,
  );
}
