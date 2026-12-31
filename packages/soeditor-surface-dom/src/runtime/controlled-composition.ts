import {
  $addUpdateTag,
  $copyNode,
  $createRangeSelection,
  $getNodeByKey,
  $getSelection,
  $isElementNode,
  $isLineBreakNode,
  $isRangeSelection,
  $isTextNode,
  $setCompositionKey,
  $setSelection,
  COMPOSITION_END_TAG,
  type EditorState,
  type ElementNode,
  type LexicalEditor,
  type LexicalNode,
  type PointType,
} from "lexical";

import { getDomInlineCaretPolicies } from "./inline-caret-runtime.js";
import {
  getDomInlineCaretOwnerTarget,
  type DomInlineCaretOwnerTarget,
} from "./inline-caret-protocol.js";
import { safelyResolveDomInlineCaretOwnerAccess } from "./inline-caret-access.js";

export const DOM_CONTROLLED_COMPOSITION_UPDATE_TAG =
  "soeditor:dom-composition-input";

/** Original immutable source receipt owned by the existing DOM IME lifecycle. */
export interface DomControlledCompositionReceipt {
  readonly editorState: EditorState;
  readonly target: DomInlineCaretOwnerTarget;
  readonly sourceKey: string;
  readonly anchorOffset: number;
  readonly focusOffset: number;
}

export function captureDomControlledComposition(
  editor: LexicalEditor,
  editorState: EditorState,
): DomControlledCompositionReceipt | null {
  const policies = getDomInlineCaretPolicies(editor);
  if (policies === undefined) return null;
  return editor.read(editorState, () => {
    const selection = $getSelection();
    if (!$isRangeSelection(selection)) return null;
    let node: LexicalNode | null = selection.anchor.getNode();
    while (node !== null) {
      const element = editor.getElementByKey(node.getKey());
      const target =
        element === null ? null : getDomInlineCaretOwnerTarget(element);
      const policy =
        target === null ? undefined : policies.get(target.policyId);
      if (
        $isElementNode(node) &&
        element !== null &&
        target !== null &&
        policy?.validateTextContent !== undefined
      ) {
        const access = safelyResolveDomInlineCaretOwnerAccess(
          policy,
          editor,
          target,
          element,
        );
        const anchorOffset = $textOffsetWithin(node, selection.anchor);
        const focusOffset = $textOffsetWithin(node, selection.focus);
        const source =
          selection.anchor.type === "text"
            ? selection.anchor.getNode()
            : node.getFirstDescendant();
        if (
          access.status === "active" &&
          access.textInput === "controlled" &&
          anchorOffset !== null &&
          focusOffset !== null &&
          source !== null
        ) {
          return Object.freeze({
            editorState,
            target,
            sourceKey: source.getKey(),
            anchorOffset,
            focusOffset,
          });
        }
      }
      node = node.getParent();
    }
    return null;
  });
}

export function isDomControlledCompositionCurrent(
  editor: LexicalEditor,
  receipt: DomControlledCompositionReceipt,
): boolean {
  return editor.read(() => {
    const owner = $getNodeByKey(receipt.target.nodeKey);
    const source = $getNodeByKey(receipt.sourceKey);
    if (!$isElementNode(owner) || source === null || !source.isAttached())
      return false;
    let current: LexicalNode | null = source;
    while (current !== null && !current.is(owner))
      current = current.getParent();
    const element = editor.getElementByKey(owner.getKey());
    const target =
      element === null ? null : getDomInlineCaretOwnerTarget(element);
    return (
      current !== null &&
      target?.policyId === receipt.target.policyId &&
      target.instanceId === receipt.target.instanceId
    );
  });
}

/** Non-native writes revoke the original source receipt instead of overwriting them. */
export function domControlledCompositionSourceChanged(
  previous: EditorState,
  next: EditorState,
  receipt: DomControlledCompositionReceipt,
): boolean {
  const snapshot = (state: EditorState) =>
    state.read(() => {
      const owner = $getNodeByKey(receipt.target.nodeKey);
      if (!$isElementNode(owner)) return null;
      const leaves: Array<readonly [string, string]> = [];
      const visit = (node: LexicalNode): void => {
        if ($isElementNode(node)) node.getChildren().forEach(visit);
        else leaves.push([node.getKey(), node.getTextContent()]);
      };
      visit(owner);
      return leaves;
    });
  const before = snapshot(previous);
  const after = snapshot(next);
  return (
    before === null ||
    after === null ||
    before.length !== after.length ||
    before.some(
      (leaf, index) =>
        leaf[0] !== after[index]?.[0] || leaf[1] !== after[index]?.[1],
    )
  );
}

/**
 * Native preedit remains Lexical-owned. At formal end, validate the candidate
 * against the original selection, then reject only this still-owned source
 * transaction. Other document edits and the owner's current config survive.
 */
export function rejectInvalidDomControlledComposition(
  editor: LexicalEditor,
  receipt: DomControlledCompositionReceipt,
  committedText: string,
): boolean {
  const policy = getDomInlineCaretPolicies(editor)?.get(
    receipt.target.policyId,
  );
  if (policy?.validateTextContent === undefined) return false;
  const initial = editor.read(receipt.editorState, () => {
    const owner = $getNodeByKey(receipt.target.nodeKey);
    if (!$isElementNode(owner)) return null;
    const start = Math.min(receipt.anchorOffset, receipt.focusOffset);
    const end = Math.max(receipt.anchorOffset, receipt.focusOffset);
    const value = owner.getTextContent();
    return {
      value,
      prefix: value.slice(0, start),
      suffix: value.slice(end),
      children: owner.getChildren().map($captureNode),
    };
  });
  if (initial === null) return false;
  const current = isDomControlledCompositionCurrent(editor, receipt);
  const candidate = initial.prefix + committedText + initial.suffix;
  const valid =
    current &&
    editor.read(
      () =>
        policy.validateTextContent!(editor, receipt.target, candidate) === true,
    );
  if (valid) return false;
  editor.update(
    () => {
      const owner = $getNodeByKey(receipt.target.nodeKey);
      $setCompositionKey(null);
      $addUpdateTag(COMPOSITION_END_TAG);
      if (!$isElementNode(owner)) return;
      const value = owner.getTextContent();
      // A host may replace the source while the OS is composing. Its new value
      // is authoritative; a stale IME end cannot restore the old checkpoint.
      if (
        !current ||
        !value.startsWith(initial.prefix) ||
        !value.endsWith(initial.suffix)
      ) {
        owner.markDirty();
        return;
      }
      const previousChildren = owner.getChildren();
      owner.append(...initial.children.map($restoreNode));
      for (const child of previousChildren) child.remove();
      const selection = $createRangeSelection();
      $setPointAtOffset(selection.anchor, owner, receipt.anchorOffset);
      $setPointAtOffset(selection.focus, owner, receipt.focusOffset);
      $setSelection(selection);
    },
    { discrete: true },
  );
  return true;
}

interface OriginalNode {
  readonly node: LexicalNode;
  readonly children?: readonly OriginalNode[];
}

function $captureNode(node: LexicalNode): OriginalNode {
  return {
    node,
    ...($isElementNode(node)
      ? { children: node.getChildren().map($captureNode) }
      : {}),
  };
}

function $restoreNode(original: OriginalNode): LexicalNode {
  const node = $copyNode(original.node);
  if ($isElementNode(node) && original.children !== undefined)
    node.append(...original.children.map($restoreNode));
  return node;
}

function $textOffsetWithin(
  owner: ElementNode,
  point: PointType,
): number | null {
  let offset = 0;
  const visit = (node: LexicalNode): number | null => {
    if (node.getKey() === point.key) {
      if (point.type === "text" && $isTextNode(node))
        return offset + point.offset;
      if (point.type === "element" && $isElementNode(node))
        return (
          offset +
          node
            .getChildren()
            .slice(0, point.offset)
            .reduce((sum, child) => sum + child.getTextContentSize(), 0)
        );
      return null;
    }
    if ($isElementNode(node)) {
      for (const child of node.getChildren()) {
        const result = visit(child);
        if (result !== null) return result;
      }
    } else offset += node.getTextContentSize();
    return null;
  };
  return visit(owner);
}

function $setPointAtOffset(
  point: PointType,
  owner: ElementNode,
  offset: number,
): void {
  if (owner.getTextContentSize() === 0) {
    point.set(owner.getKey(), 0, "element");
    return;
  }
  let remaining = offset;
  const visit = (node: LexicalNode): boolean => {
    if ($isTextNode(node)) {
      if (remaining <= node.getTextContentSize()) {
        point.set(node.getKey(), remaining, "text");
        return true;
      }
      remaining -= node.getTextContentSize();
    } else if ($isLineBreakNode(node)) {
      if (remaining <= 1) {
        const parent = node.getParentOrThrow();
        point.set(
          parent.getKey(),
          node.getIndexWithinParent() + remaining,
          "element",
        );
        return true;
      }
      remaining -= 1;
    } else if ($isElementNode(node)) {
      for (const child of node.getChildren()) if (visit(child)) return true;
    }
    return false;
  };
  if (!visit(owner))
    point.set(owner.getKey(), owner.getChildrenSize(), "element");
}
