import {
  $getSelection,
  $isRangeSelection,
  $isNodeSelection,
  $isElementNode,
  type LexicalEditor,
  type LexicalNode,
} from "lexical";
import { canComposeInlineOwnerRange } from "@soeditor/render-kernel";

import {
  assertDomInlineCaretPolicyId,
  getDomInlineCaretOwnerTarget,
  type DomInlineCaretOwnerAccess,
  type DomInlineCaretOwnerTarget,
  type DomInlineCaretPolicy,
} from "./inline-caret-protocol.js";

export interface RegisteredDomInlineCaretPolicy {
  readonly id: string;
  readonly resolveOwnerAccess: DomInlineCaretPolicy["resolveOwnerAccess"];
  readonly validateTextContent?: DomInlineCaretPolicy["validateTextContent"];
}

const INACTIVE_OWNER_ACCESS: DomInlineCaretOwnerAccess = Object.freeze({
  status: "inactive",
});

export function snapshotDomInlineCaretPolicy(
  policy: DomInlineCaretPolicy,
): RegisteredDomInlineCaretPolicy {
  if (typeof policy !== "object" || policy === null) {
    throw new TypeError("Dom inline caret policy must be an object");
  }
  const id = policy.id;
  const resolveOwnerAccess = policy.resolveOwnerAccess;
  const validateTextContent = policy.validateTextContent;
  assertDomInlineCaretPolicyId(id);
  if (typeof resolveOwnerAccess !== "function") {
    throw new TypeError(
      "Dom inline caret policy requires a resolveOwnerAccess function",
    );
  }
  if (
    validateTextContent !== undefined &&
    typeof validateTextContent !== "function"
  )
    throw new TypeError("Dom inline caret text validation must be a function");
  return Object.freeze({
    id,
    resolveOwnerAccess,
    ...(validateTextContent === undefined ? {} : { validateTextContent }),
  });
}

/**
 * Resolve product access in an already-active Lexical read/update context.
 * Invalid/throwing product callbacks fail closed to `inactive`.
 */
export function safelyResolveDomInlineCaretOwnerAccess(
  policy: RegisteredDomInlineCaretPolicy,
  editor: LexicalEditor,
  target: DomInlineCaretOwnerTarget,
  ownerElement: HTMLElement,
): DomInlineCaretOwnerAccess {
  try {
    const access = policy.resolveOwnerAccess(editor, target, ownerElement);
    if (access?.status === "inactive") return INACTIVE_OWNER_ACCESS;
    if (
      access?.status === "active" &&
      (access.content === "editable" ||
        access.content === "readonly" ||
        access.content === "control") &&
      (access.nodeSelection === undefined ||
        access.nodeSelection === "whole") &&
      (access.navigationCommand === undefined ||
        (typeof access.navigationCommand === "object" &&
          access.navigationCommand !== null &&
          !Array.isArray(access.navigationCommand))) &&
      (access.contentActive === undefined ||
        typeof access.contentActive === "boolean") &&
      (access.keyCommand === undefined ||
        typeof access.keyCommand === "boolean") &&
      (access.textInput === undefined || access.textInput === "controlled") &&
      (access.contentNavigation === undefined ||
        access.contentNavigation === "text") &&
      (access.compositionScope === undefined ||
        access.compositionScope === "owner") &&
      (access.ownerSelection === undefined ||
        access.ownerSelection === "whole") &&
      (access.pointerSelection === undefined ||
        access.pointerSelection === "content-nearest")
    ) {
      return Object.freeze({
        status: "active",
        content: access.content,
        ...(access.navigationCommand === undefined
          ? {}
          : { navigationCommand: access.navigationCommand }),
        ...(access.contentActive === undefined
          ? {}
          : { contentActive: access.contentActive }),
        ...(access.keyCommand === undefined
          ? {}
          : { keyCommand: access.keyCommand }),
        ...(access.nodeSelection === undefined
          ? {}
          : { nodeSelection: access.nodeSelection }),
        ...(access.textInput === undefined
          ? {}
          : { textInput: access.textInput }),
        ...(access.contentNavigation === undefined
          ? {}
          : { contentNavigation: access.contentNavigation }),
        ...(access.compositionScope === undefined
          ? {}
          : { compositionScope: access.compositionScope }),
        ...(access.ownerSelection === undefined
          ? {}
          : { ownerSelection: access.ownerSelection }),
        ...(access.pointerSelection === undefined
          ? {}
          : { pointerSelection: access.pointerSelection }),
      });
    }
  } catch {
    // Product callbacks are isolated from the editor-owned runtime.
  }
  return INACTIVE_OWNER_ACCESS;
}

/**
 * Whether the current logical selection touches source owned by a registered
 * inline owner whose product access marks that source readonly.
 *
 * A collapsed ElementPoint beside the owner is deliberately not considered
 * inside that owner; owner-before/owner-after belongs to surrounding flow.
 */
export function selectionTouchesReadonlyDomInlineOwner(
  editor: LexicalEditor,
  policies: ReadonlyMap<string, RegisteredDomInlineCaretPolicy>,
): boolean {
  return editor.read(() => {
    const selection = $getSelection();
    if ($isNodeSelection(selection)) {
      const containsReadonlyOwner = (node: LexicalNode): boolean =>
        nodeOrAncestorIsReadonlyOwner(editor, policies, node) ||
        ($isElementNode(node) &&
          node.getChildren().some(containsReadonlyOwner));
      return selection.getNodes().some(containsReadonlyOwner);
    }
    if (!$isRangeSelection(selection)) return false;

    if (selection.isCollapsed()) {
      return nodeOrAncestorIsReadonlyOwner(
        editor,
        policies,
        selection.anchor.getNode(),
      );
    }

    const visited = new Set<string>();
    const nodes: LexicalNode[] = [
      selection.anchor.getNode(),
      selection.focus.getNode(),
      ...selection.getNodes(),
    ];
    return nodes.some((node) => {
      let current: LexicalNode | null = node;
      while (current !== null) {
        if (!visited.has(current.getKey())) {
          visited.add(current.getKey());
          if (nodeIsReadonlyOwner(editor, policies, current)) return true;
        }
        current = current.getParent();
      }
      return false;
    });
  });
}

/** True only when the live source selection opted into controlled text input. */
export function selectionUsesControlledDomInlineInput(
  editor: LexicalEditor,
  policies: ReadonlyMap<string, RegisteredDomInlineCaretPolicy>,
): boolean {
  return editor.read("pending", () => {
    const selection = $getSelection();
    if (!$isRangeSelection(selection)) return false;
    return [selection.anchor.getNode(), selection.focus.getNode()].some(
      (node) => {
        let current: LexicalNode | null = node;
        while (current !== null) {
          const owner = editor.getElementByKey(current.getKey());
          const target =
            owner === null ? null : getDomInlineCaretOwnerTarget(owner);
          const policy =
            target === null ? undefined : policies.get(target.policyId);
          if (
            owner !== null &&
            target !== null &&
            policy !== undefined &&
            target.nodeKey === current.getKey()
          ) {
            const access = safelyResolveDomInlineCaretOwnerAccess(
              policy,
              editor,
              target,
              owner,
            );
            if (access.status === "active" && access.textInput === "controlled")
              return true;
          }
          current = current.getParent();
        }
        return false;
      },
    );
  });
}

export function canComposeDomInlineSelection(
  editor: LexicalEditor,
  policies: ReadonlyMap<string, RegisteredDomInlineCaretPolicy>,
): boolean {
  return editor.read(() => {
    const selection = $getSelection();
    if (!$isRangeSelection(selection)) return false;
    const ownerForNode = (node: LexicalNode): string | null => {
      let current: LexicalNode | null = node;
      while (current !== null) {
        const element = editor.getElementByKey(current.getKey());
        const target =
          element === null ? null : getDomInlineCaretOwnerTarget(element);
        const policy =
          target === null ? undefined : policies.get(target.policyId);
        if (element !== null && target !== null && policy !== undefined) {
          const access = safelyResolveDomInlineCaretOwnerAccess(
            policy,
            editor,
            target,
            element,
          );
          if (
            access.status === "active" &&
            (access.compositionScope === "owner" ||
              access.content === "control")
          )
            return current.getKey();
        }
        current = current.getParent();
      }
      return null;
    };
    const touchedOwners = selection.isCollapsed()
      ? []
      : selection
          .getNodes()
          .map(ownerForNode)
          .filter((key): key is string => key !== null);
    return canComposeInlineOwnerRange({
      anchorOwner: ownerForNode(selection.anchor.getNode()),
      focusOwner: ownerForNode(selection.focus.getNode()),
      touchedOwners,
    });
  });
}

function nodeOrAncestorIsReadonlyOwner(
  editor: LexicalEditor,
  policies: ReadonlyMap<string, RegisteredDomInlineCaretPolicy>,
  node: LexicalNode,
): boolean {
  let current: LexicalNode | null = node;
  while (current !== null) {
    if (nodeIsReadonlyOwner(editor, policies, current)) return true;
    current = current.getParent();
  }
  return false;
}

function nodeIsReadonlyOwner(
  editor: LexicalEditor,
  policies: ReadonlyMap<string, RegisteredDomInlineCaretPolicy>,
  node: LexicalNode,
): boolean {
  const ownerElement = editor.getElementByKey(node.getKey());
  if (ownerElement === null) return false;
  const target = getDomInlineCaretOwnerTarget(ownerElement);
  if (target === null || target.nodeKey !== node.getKey()) return false;
  const policy = policies.get(target.policyId);
  if (policy === undefined) return false;
  const access = safelyResolveDomInlineCaretOwnerAccess(
    policy,
    editor,
    target,
    ownerElement,
  );
  return access.status === "active" && access.content === "readonly";
}
