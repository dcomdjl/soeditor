import {
  $getState,
  $isElementNode,
  $setState,
  createState,
  type ElementNode,
  type LexicalNode,
  type RootNode,
} from "lexical";

import type { CanvasFragmentBreakPolicy } from "@soeditor/surface-canvas/extension";

import {
  $getPageTemplateFooter,
  $getPageTemplateHeader,
  $isPageSectionNode,
  type PageSectionNode,
} from "../document/page-section-node.js";
import { PAGE_TEMPLATE_IDS } from "../model/page-template.js";

export interface BlockPaginationPolicy {
  /** Start this block on a new physical page when content precedes it. */
  readonly breakBefore: boolean;
  /** Keep all visual lines of this block on one page when they can fit. */
  readonly keepTogether: boolean;
  /** Keep this block with the following block chain when it can fit. */
  readonly keepWithNext: boolean;
  /** Minimum lines retained at the bottom of a page when a block splits. */
  readonly orphanLines: number;
  /** Minimum lines carried to the top of the next page when a block splits. */
  readonly widowLines: number;
}

export type BlockPaginationPolicyInput = Partial<BlockPaginationPolicy>;

export const DEFAULT_BLOCK_PAGINATION_POLICY: BlockPaginationPolicy =
  Object.freeze({
    breakBefore: false,
    keepTogether: false,
    keepWithNext: false,
    // A value of one preserves the current complete-line paginator while
    // allowing products to opt into traditional two-line widow/orphan rules.
    orphanLines: 1,
    widowLines: 1,
  });

const blockPaginationPolicyState = createState("soeditorPagePolicy", {
  parse: parseBlockPaginationPolicy,
  isEqual: blockPaginationPoliciesEqual,
});

/** Read the immutable pagination policy attached to one block element. */
export function $getBlockPaginationPolicy(
  node: ElementNode,
): BlockPaginationPolicy {
  return $getState(node, blockPaginationPolicyState);
}

/**
 * Replace one block's pagination policy. The value is ordinary Lexical
 * NodeState, so serialization, history and collaboration use Lexical's normal
 * data path rather than a Pages-side registry.
 */
export function $setBlockPaginationPolicy<TNode extends ElementNode>(
  node: TNode,
  input: BlockPaginationPolicyInput,
): TNode {
  const normalized = normalizeBlockPaginationPolicy(input);
  if (
    node.isAttached() &&
    !blockPaginationPoliciesEqual(
      normalized,
      DEFAULT_BLOCK_PAGINATION_POLICY,
    ) &&
    !$isSupportedBlockPaginationPolicyTarget(node)
  ) {
    throw unsupportedPolicyTargetError(node);
  }
  return $setState(node, blockPaginationPolicyState, normalized) as TNode;
}

/**
 * Pages currently projects one break policy per top-level linear flow object.
 * Nested structural descendants therefore fail before document composition
 * instead of being silently widened to their owning table/grid object.
 */
export function $validatePageSectionBlockPaginationPolicies(
  page: PageSectionNode,
): void {
  assertDefaultPolicy(page);
  const directChildren = new Set(
    page.getChildren().map((child) => child.getKey()),
  );
  const pending: LexicalNode[] = [...page.getChildren()];
  while (pending.length > 0) {
    const node = pending.pop()!;
    if (!$isElementNode(node)) {
      continue;
    }
    const policy = $getBlockPaginationPolicy(node);
    if (
      !directChildren.has(node.getKey()) &&
      !blockPaginationPoliciesEqual(policy, DEFAULT_BLOCK_PAGINATION_POLICY)
    ) {
      throw unsupportedPolicyTargetError(node);
    }
    pending.push(...node.getChildren());
  }

  for (const templateId of PAGE_TEMPLATE_IDS) {
    assertDefaultPoliciesInSubtree($getPageTemplateHeader(page, templateId));
    assertDefaultPoliciesInSubtree($getPageTemplateFooter(page, templateId));
  }
}

/**
 * Reject Pages-owned policy state anywhere in a continuous Root tree.
 *
 * A detached node may receive NodeState before it has a parent, and imported
 * JSON bypasses the public setter entirely. Root attachment is therefore the
 * first boundary where the final target can always be validated.
 */
export function $validatePagesRootBlockPaginationPolicies(
  root: RootNode,
): void {
  assertDefaultPolicy(root);
  for (const child of root.getChildren()) {
    if (!$isPageSectionNode(child)) {
      assertDefaultPoliciesInSubtree(child);
    }
  }
}

/** Validate the isolated header/footer tree at its own dirty boundary. */
export function $validatePageRegionBlockPaginationPolicies(
  region: ElementNode,
): void {
  assertDefaultPoliciesInSubtree(region);
}

export function normalizeBlockPaginationPolicy(
  input: BlockPaginationPolicyInput = {},
): BlockPaginationPolicy {
  return Object.freeze({
    breakBefore: booleanValue(
      input.breakBefore,
      DEFAULT_BLOCK_PAGINATION_POLICY.breakBefore,
      "breakBefore",
    ),
    keepTogether: booleanValue(
      input.keepTogether,
      DEFAULT_BLOCK_PAGINATION_POLICY.keepTogether,
      "keepTogether",
    ),
    keepWithNext: booleanValue(
      input.keepWithNext,
      DEFAULT_BLOCK_PAGINATION_POLICY.keepWithNext,
      "keepWithNext",
    ),
    orphanLines: lineCount(
      input.orphanLines,
      DEFAULT_BLOCK_PAGINATION_POLICY.orphanLines,
      "orphanLines",
    ),
    widowLines: lineCount(
      input.widowLines,
      DEFAULT_BLOCK_PAGINATION_POLICY.widowLines,
      "widowLines",
    ),
  });
}

export function blockPaginationPoliciesEqual(
  left: BlockPaginationPolicy,
  right: BlockPaginationPolicy,
): boolean {
  return (
    left === right ||
    (left.breakBefore === right.breakBefore &&
      left.keepTogether === right.keepTogether &&
      left.keepWithNext === right.keepWithNext &&
      left.orphanLines === right.orphanLines &&
      left.widowLines === right.widowLines)
  );
}

/** Map the persisted Pages policy to Core's product-neutral fragment contract. */
export function toCanvasFragmentBreakPolicy(
  policy: BlockPaginationPolicy,
): CanvasFragmentBreakPolicy {
  return Object.freeze({
    breakBefore: policy.breakBefore ? "forced" : "auto",
    breakInside: policy.keepTogether ? "avoid" : "auto",
    keepWithNext: policy.keepWithNext,
    minimumStartUnits: policy.orphanLines,
    minimumEndUnits: policy.widowLines,
  });
}

function $isSupportedBlockPaginationPolicyTarget(node: ElementNode): boolean {
  return $isPageSectionNode(node.getParent());
}

function assertDefaultPoliciesInSubtree(root: LexicalNode): void {
  const pending: LexicalNode[] = [root];
  while (pending.length > 0) {
    const node = pending.pop()!;
    if (!$isElementNode(node)) {
      continue;
    }
    assertDefaultPolicy(node);
    pending.push(...node.getChildren());
  }
}

function assertDefaultPolicy(node: ElementNode): void {
  if (
    !blockPaginationPoliciesEqual(
      $getBlockPaginationPolicy(node),
      DEFAULT_BLOCK_PAGINATION_POLICY,
    )
  ) {
    throw unsupportedPolicyTargetError(node);
  }
}

function unsupportedPolicyTargetError(node: ElementNode): Error {
  return new Error(
    `Block pagination policy on ${node.getType()} node ${node.getKey()} must target a direct PageSectionNode body block`,
  );
}

function parseBlockPaginationPolicy(value: unknown): BlockPaginationPolicy {
  if (value === undefined) {
    return DEFAULT_BLOCK_PAGINATION_POLICY;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError("Serialized block pagination policy must be an object");
  }
  return normalizeBlockPaginationPolicy(value as BlockPaginationPolicyInput);
}

function booleanValue(
  value: boolean | undefined,
  fallback: boolean,
  label: string,
): boolean {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== "boolean") {
    throw new TypeError(`Block pagination ${label} must be a boolean`);
  }
  return value;
}

function lineCount(
  value: number | undefined,
  fallback: number,
  label: string,
): number {
  if (value === undefined) {
    return fallback;
  }
  if (!Number.isInteger(value) || value < 1 || value > 100) {
    throw new RangeError(
      `Block pagination ${label} must be an integer between 1 and 100`,
    );
  }
  return value;
}
