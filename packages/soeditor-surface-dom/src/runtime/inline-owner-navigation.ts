import {
  $getNodeByKey,
  $getSelection,
  $getNearestNodeFromDOMNode,
  $isDecoratorNode,
  $isElementNode,
  $isNodeSelection,
  $isRangeSelection,
  $isTextNode,
  type EditorState,
  type LexicalEditor,
  type LexicalCommand,
  type LexicalNode,
  type RangeSelection,
} from "lexical";
import {
  $applyInlineCaretAction,
  $getAdjacentInlineCaretNode,
  $resolveInlineCaretActionPoint,
} from "@soeditor/core/surface";
import {
  inlineOwnerArrowNavigationRequest,
  inlineOwnerOutwardSides,
  isWholeOwnerSelectionTarget,
  resolveInlineOwnerArrow,
  resolveInlineOwnerPointerIntent,
} from "@soeditor/render-kernel";
import type {
  InlineOwnerArrowContext,
  InlineOwnerArrowOwner,
  InlineOwnerNavigationRequest,
  InlineOwnerOutwardSides,
} from "@soeditor/render-kernel";
import {
  safelyResolveDomInlineCaretOwnerAccess,
  type RegisteredDomInlineCaretPolicy,
} from "./inline-caret-access.js";
import {
  registeredDomInlineCaretOwnerAncestor,
  getDomInlineCaretOwnerTarget,
  SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_PART_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_START_ATTRIBUTE,
} from "./inline-caret-protocol.js";
import type { DomInlineCaretOwnerTarget } from "./inline-caret-protocol.js";
import {
  $selectAroundDomInlineOwner,
  $selectDomInlineOwner,
} from "./inline-owner-selection.js";
import {
  domTextBoundaryOutwardDirection,
  domTextBoundaryNavigation,
  domInlineCaretHitFromPoint,
} from "./inline-caret-hit.js";

export function nodeSelectionIsExactly(
  editorState: EditorState,
  nodeKey: string,
): boolean {
  return editorState.read(() => {
    const selection = $getSelection();
    return (
      $isNodeSelection(selection) &&
      selection.getNodes().length === 1 &&
      selection.getNodes()[0]?.getKey() === nodeKey
    );
  });
}

export function wholeOwnerPointerSelectsOwner(
  wholeOwner: NonNullable<ReturnType<typeof wholeOwnerSelectionCandidate>>,
): boolean {
  return (
    resolveInlineOwnerPointerIntent({
      content: wholeOwner.content,
      ...(wholeOwner.ownerSelection === undefined
        ? {}
        : { ownerSelection: wholeOwner.ownerSelection }),
      ...(wholeOwner.pointerSelection === undefined
        ? {}
        : { pointerSelection: wholeOwner.pointerSelection }),
      hit: wholeOwner.insideContent
        ? { kind: "content" }
        : { kind: "shell", action: "preserve" },
    }).kind === "select-owner"
  );
}

export function selectedWholeOwnerCandidateForTarget(
  editor: LexicalEditor,
  policies: ReadonlyMap<string, RegisteredDomInlineCaretPolicy>,
  eventTarget: EventTarget | null,
  editorRoot: HTMLElement | null,
): ReturnType<typeof wholeOwnerSelectionCandidate> {
  if (editorRoot === null) return null;
  const ownerWindow = editorRoot.ownerDocument.defaultView;
  if (ownerWindow === null) return null;
  const eventNode =
    eventTarget instanceof ownerWindow.Node ? eventTarget : null;
  if (eventNode === null) return null;
  const selected = currentWholeOwnerSelection(editor, policies);
  if (selected === null || !selected.owner.contains(eventNode)) return null;
  // A selected container cannot take pointer ownership away from an active nested content owner.
  const element =
    eventNode instanceof ownerWindow.Element
      ? (eventNode as HTMLElement)
      : eventNode.parentElement;
  const nestedOwner =
    element === null ? null : registeredDomInlineCaretOwnerAncestor(element);
  if (nestedOwner !== null && nestedOwner !== selected.owner) {
    const target = getDomInlineCaretOwnerTarget(nestedOwner);
    const policy = target === null ? undefined : policies.get(target.policyId);
    if (
      target !== null &&
      policy !== undefined &&
      editor.read(
        () =>
          safelyResolveDomInlineCaretOwnerAccess(
            policy,
            editor,
            target,
            nestedOwner,
          ).status === "active",
      )
    )
      return null;
  }
  const contentElement = selected.owner.querySelector<HTMLElement>(
    `[${SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE}]`,
  );
  return Object.freeze({
    owner: selected.owner,
    target: selected.target,
    content: selected.content,
    ...(selected.ownerSelection === undefined
      ? {}
      : { ownerSelection: selected.ownerSelection }),
    ...(selected.pointerSelection === undefined
      ? {}
      : { pointerSelection: selected.pointerSelection }),
    insideContent:
      contentElement !== null && contentElement.contains(eventNode),
  });
}

export function currentWholeOwnerSelection(
  editor: LexicalEditor,
  policies: ReadonlyMap<string, RegisteredDomInlineCaretPolicy>,
): WholeOwnerRef | null {
  return editor.read(() => {
    const selection = $getSelection();
    if (!$isNodeSelection(selection)) return null;
    const nodes = selection.getNodes();
    if (nodes.length !== 1) return null;
    return wholeOwnerRefForNode(editor, policies, nodes[0]!, true);
  });
}

/**
 * Whether the live NodeSelection names only whole owners (one or several).
 * Such a selection is inert to text input in both Surfaces; a multi-owner
 * selection must not let native input land at a stale DOM caret.
 */
export function selectionIsWholeOwnerNodeSelection(
  editor: LexicalEditor,
  policies: ReadonlyMap<string, RegisteredDomInlineCaretPolicy>,
): boolean {
  return editor.read(() => {
    const selection = $getSelection();
    if (!$isNodeSelection(selection)) return false;
    const nodes = selection.getNodes();
    return (
      nodes.length > 0 &&
      nodes.every(
        (node) => wholeOwnerRefForNode(editor, policies, node, true) !== null,
      )
    );
  });
}

export function wholeOwnerSelectionCandidate(
  editor: LexicalEditor,
  policies: ReadonlyMap<string, RegisteredDomInlineCaretPolicy>,
  eventTarget: EventTarget | null,
  editorRoot: HTMLElement | null,
): Readonly<{
  readonly owner: HTMLElement;
  readonly target: DomInlineCaretOwnerTarget;
  readonly content: "editable" | "readonly" | "control";
  readonly ownerSelection?: "whole";
  readonly pointerSelection?: "content-nearest";
  readonly insideContent: boolean;
}> | null {
  if (editorRoot === null) return null;
  const ownerWindow = editorRoot.ownerDocument.defaultView;
  if (ownerWindow === null) return null;
  const element =
    eventTarget instanceof ownerWindow.Element
      ? (eventTarget as HTMLElement)
      : eventTarget instanceof ownerWindow.Node
        ? eventTarget.parentElement
        : null;
  if (element === null || !editorRoot.contains(element)) return null;
  const owner = registeredDomInlineCaretOwnerAncestor(element);
  if (owner === null || !editorRoot.contains(owner)) return null;
  const target = getDomInlineCaretOwnerTarget(owner);
  if (target === null) return null;
  const policy = policies.get(target.policyId);
  if (policy === undefined) return null;
  let accessSnapshot: Readonly<{
    readonly content: "editable" | "readonly" | "control";
    readonly ownerSelection?: "whole";
    readonly pointerSelection?: "content-nearest";
  }> | null = null;
  editor.read("pending", () => {
    const node = $getNodeByKey(target.nodeKey);
    if (
      node === null ||
      !node.isAttached() ||
      editor.getElementByKey(node.getKey()) !== owner
    ) {
      return;
    }
    const access = safelyResolveDomInlineCaretOwnerAccess(
      policy,
      editor,
      target,
      owner,
    );
    if (
      access.status === "active" &&
      (access.ownerSelection === "whole" ||
        access.pointerSelection === "content-nearest")
    ) {
      accessSnapshot = Object.freeze({
        content: access.content,
        ...(access.ownerSelection === undefined
          ? {}
          : { ownerSelection: access.ownerSelection }),
        ...(access.pointerSelection === undefined
          ? {}
          : { pointerSelection: access.pointerSelection }),
      });
    }
  });
  if (accessSnapshot === null) return null;
  const resolvedAccess = accessSnapshot as Readonly<{
    readonly content: "editable" | "readonly" | "control";
    readonly ownerSelection?: "whole";
    readonly pointerSelection?: "content-nearest";
  }>;
  const contentElement = owner.querySelector<HTMLElement>(
    `[${SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE}]`,
  );
  return Object.freeze({
    owner,
    target,
    ...resolvedAccess,
    insideContent: contentElement !== null && contentElement.contains(element),
  });
}

type WholeOwnerRef = Readonly<{
  readonly nodeKey: string;
  readonly owner: HTMLElement;
  readonly target: DomInlineCaretOwnerTarget;
  readonly content: "editable" | "readonly" | "control";
  readonly navigationCommand?: LexicalCommand<InlineOwnerNavigationRequest>;
  readonly contentActive?: boolean;
  readonly keyCommand?: boolean;
  readonly ownerSelection?: "whole";
  readonly pointerSelection?: "content-nearest";
}>;

export function $domTextNavigationOwner(
  editor: LexicalEditor,
  policies: ReadonlyMap<string, RegisteredDomInlineCaretPolicy>,
  node: LexicalNode,
): WholeOwnerRef | null {
  let current: LexicalNode | null = node;
  while (current !== null) {
    const owner = editor.getElementByKey(current.getKey());
    const target = owner === null ? null : getDomInlineCaretOwnerTarget(owner);
    const policy = target === null ? undefined : policies.get(target.policyId);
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
      if (access.status === "active" && access.contentNavigation === "text") {
        return {
          nodeKey: current.getKey(),
          owner,
          target,
          content: access.content,
          ...(access.navigationCommand === undefined
            ? {}
            : { navigationCommand: access.navigationCommand }),
        };
      }
    }
    current = current.getParent();
  }
  return null;
}

/** A mounted DOM Surface owns physical navigation; null delegates other owners. */
export function $handleDomTextContentArrow(
  editor: LexicalEditor,
  policies: ReadonlyMap<string, RegisteredDomInlineCaretPolicy>,
  root: HTMLElement | null,
  event: KeyboardEvent,
): boolean | null {
  if (
    root === null ||
    (event.key !== "ArrowLeft" && event.key !== "ArrowRight")
  )
    return null;
  const evidence = $domTextArrowEvidence(editor, policies);
  const outcome = resolveInlineOwnerArrow({
    context: evidence.context,
    side: event.key === "ArrowLeft" ? "left" : "right",
    proposed: { kind: evidence.inward === null ? "unproven" : "proven" },
  });
  if (outcome === null) return null;
  switch (outcome.kind) {
    case "blocked":
      event.preventDefault();
      return true;
    case "native": {
      // Native caret motion already has the correct bidi/grapheme geometry.
      // Consuming the command without preventing its native default shields
      // it from the logical-only fallback installed for headless editing.
      if (outcome.step === "content-interior" || evidence.inward === null)
        return true;
      // Chromium may otherwise move into an adjacent contenteditable=false
      // wrapper at a bidi seam. This is the edge's proven adjacent glyph,
      // not a logical-direction estimate from the enclosing paragraph.
      const selection = $getSelection();
      if ($isRangeSelection(selection)) {
        const { key, offset } = evidence.inward;
        selection.anchor.set(key, offset, "text");
        selection.focus.set(key, offset, "text");
      }
      event.preventDefault();
      return true;
    }
    case "action": {
      const owner = evidence.owners.get(outcome.ownerKey);
      if (owner === undefined) return null;
      event.preventDefault();
      if (
        $dispatchDomOwnerNavigation(
          editor,
          owner,
          outcome.action,
          outcome.origin,
        )
      )
        return true;
      $applyInlineCaretAction(
        { ownerKey: owner.nodeKey, boundaryKey: owner.nodeKey },
        outcome.action,
      );
      return true;
    }
    default:
      return null;
  }
}

interface DomTextArrowEvidence {
  readonly context: InlineOwnerArrowContext;
  readonly owners: ReadonlyMap<string, WholeOwnerRef>;
  /** Proven inward glyph step from the content edge the caret rests on. */
  readonly inward: Readonly<{ key: string; offset: number }> | null;
}

const OTHER_ARROW_CONTEXT: InlineOwnerArrowContext = Object.freeze({
  kind: "other",
});

/**
 * Text-layer (R13) evidence: owners resolve through `contentNavigation:
 * "text"` and their outward sides come from proven glyph geometry
 * ({@link domTextBoundaryOutwardDirection}), never from CSS direction.
 */
function $domTextArrowEvidence(
  editor: LexicalEditor,
  policies: ReadonlyMap<string, RegisteredDomInlineCaretPolicy>,
): DomTextArrowEvidence {
  const owners = new Map<string, WholeOwnerRef>();
  const arrowOwner = (
    ref: WholeOwnerRef,
    outward: InlineOwnerOutwardSides,
  ): InlineOwnerArrowOwner => {
    owners.set(ref.nodeKey, ref);
    return Object.freeze({
      key: ref.nodeKey,
      content: ref.content,
      contentNavigation: "text",
      outward,
    });
  };
  const result = (
    context: InlineOwnerArrowContext,
    inward: DomTextArrowEvidence["inward"] = null,
  ): DomTextArrowEvidence => Object.freeze({ context, owners, inward });
  const selection = $getSelection();
  if ($isNodeSelection(selection)) {
    const nodes = selection.getNodes();
    const owner =
      nodes.length === 1
        ? $domTextNavigationOwner(editor, policies, nodes[0]!)
        : null;
    if (owner === null) return result(OTHER_ARROW_CONTEXT);
    return result(
      Object.freeze({
        kind: "owner-selected",
        owner: arrowOwner(
          owner,
          Object.freeze({
            before: domTextBoundaryOutwardDirection(owner.owner, true),
            after: domTextBoundaryOutwardDirection(owner.owner, false),
          }),
        ),
      }),
    );
  }
  if (!$isRangeSelection(selection) || !selection.isCollapsed())
    return result(OTHER_ARROW_CONTEXT);
  const owner = $domTextNavigationOwner(
    editor,
    policies,
    selection.anchor.getNode(),
  );
  if (owner !== null) {
    const content = owner.owner.querySelector<HTMLElement>(
      `[${SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE}]`,
    );
    const source = $getNodeByKey(owner.nodeKey);
    const outward: {
      before: InlineOwnerOutwardSides["before"];
      after: InlineOwnerOutwardSides["before"];
    } = { before: null, after: null };
    const shellExit: {
      before?: "owner-before" | "owner-after";
      after?: "owner-before" | "owner-after";
    } = {};
    const atEdge = { before: false, after: false };
    let textEdge = false;
    let inward: DomTextArrowEvidence["inward"] = null;
    for (const first of [true, false]) {
      const edge = first ? "before" : "after";
      const point = $resolveInlineCaretActionPoint(
        { ownerKey: owner.nodeKey, boundaryKey: owner.nodeKey },
        first ? "content-first" : "content-last",
      );
      if (
        point === null ||
        selection.anchor.key !== point.key ||
        selection.anchor.offset !== point.offset ||
        selection.anchor.type !== point.type
      )
        continue;
      atEdge[edge] = true;
      const edgeElement =
        source?.getTextContentSize() === 0 ? owner.owner : content;
      const edgeGeometry =
        edgeElement === null
          ? null
          : domTextBoundaryNavigation(edgeElement, first);
      const side =
        edgeGeometry?.afterLastPaint === true
          ? (domTrailingContentDirection(owner.owner) ?? edgeGeometry.direction)
          : edgeElement === null
            ? null
            : domTextBoundaryOutwardDirection(edgeElement, first);
      outward[edge] = side;
      if (side === null) continue;
      const geometry =
        content === null ? null : domTextBoundaryNavigation(content, first);
      const shellAction =
        geometry === null
          ? null
          : domTextOutwardShellAction(owner.owner, geometry, side);
      if (shellAction !== null) shellExit[edge] = shellAction;
      if (
        point.type === "text" &&
        source?.getTextContentSize() !== 0 &&
        content !== null &&
        !textEdge
      ) {
        textEdge = true;
        const neighbor = domTextBoundaryNavigation(content, first);
        const textNode =
          neighbor === null ? null : $getNearestNodeFromDOMNode(neighbor.text);
        if (
          neighbor !== null &&
          $isTextNode(textNode) &&
          $domTextNavigationOwner(editor, policies, textNode)?.nodeKey ===
            owner.nodeKey
        )
          inward = Object.freeze({
            key: textNode.getKey(),
            offset: neighbor.inwardOffset,
          });
      }
    }
    return result(
      Object.freeze({
        kind: "collapsed",
        textOwner: Object.freeze({
          owner: arrowOwner(owner, Object.freeze(outward)),
          atFirst: atEdge.before,
          atLast: atEdge.after,
          textEdge,
          shellExit: Object.freeze(shellExit),
        }),
      }),
      inward,
    );
  }
  // The caret touches the edge of an adjacent owner (the owner node itself).
  const adjacent = (
    edge: "before" | "after",
  ): InlineOwnerArrowOwner | undefined => {
    const node = $getAdjacentInlineCaretNode(selection.anchor, edge);
    if (node === null) return undefined;
    const candidate = $domTextNavigationOwner(editor, policies, node);
    if (candidate === null || candidate.nodeKey !== node.getKey())
      return undefined;
    // The caret rests on the next owner's before edge or the previous
    // owner's after edge.
    const first = edge === "after";
    const side = domTextBoundaryOutwardDirection(candidate.owner, first);
    return arrowOwner(
      candidate,
      Object.freeze(
        first ? { before: side, after: null } : { before: null, after: side },
      ),
    );
  };
  const next = adjacent("after");
  const previous = adjacent("before");
  return result(
    Object.freeze({
      kind: "collapsed",
      ...(next === undefined ? {} : { next }),
      ...(previous === undefined ? {} : { previous }),
    }),
  );
}

function domTextOutwardShellAction(
  owner: HTMLElement,
  caret: { readonly x: number; readonly top: number; readonly bottom: number },
  direction: "left" | "right",
): "owner-before" | "owner-after" | null {
  const candidates: Array<{
    part: HTMLElement;
    rect: DOMRect;
    distance: number;
  }> = [];
  for (const part of owner.querySelectorAll<HTMLElement>(
    `[${SOEDITOR_INLINE_CARET_PART_ATTRIBUTE}]`,
  )) {
    if (
      part.hasAttribute(SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE) ||
      registeredDomInlineCaretOwnerAncestor(part) !== owner
    )
      continue;
    for (const rect of part.getClientRects()) {
      if (
        rect.height <= 0 ||
        rect.width <= 0 ||
        rect.bottom <= caret.top ||
        rect.top >= caret.bottom
      )
        continue;
      const distance =
        direction === "left" ? caret.x - rect.right : rect.left - caret.x;
      if (distance >= -0.5)
        candidates.push({ part, rect, distance: Math.max(0, distance) });
    }
  }
  const target = candidates.sort((a, b) => a.distance - b.distance)[0];
  if (target === undefined) return null;
  const hit = domInlineCaretHitFromPoint(
    target.part,
    target.rect.left + target.rect.width / 2,
    target.rect.top + target.rect.height / 2,
  );
  if (
    hit?.action === "owner-before" ||
    hit?.action === "content-first" ||
    hit?.action === "presentation-before"
  )
    return "owner-before";
  if (
    hit?.action === "owner-after" ||
    hit?.action === "content-last" ||
    hit?.action === "presentation-after"
  )
    return "owner-after";
  return null;
}

function domTrailingContentDirection(
  owner: HTMLElement,
): "left" | "right" | null {
  for (const part of owner.querySelectorAll<HTMLElement>(
    `[${SOEDITOR_INLINE_CARET_PART_ATTRIBUTE}]`,
  )) {
    if (
      part.hasAttribute(SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE) ||
      part.getAttribute(SOEDITOR_INLINE_CARET_START_ATTRIBUTE) !==
        "content-last"
    )
      continue;
    const direction = domTextBoundaryOutwardDirection(part, true);
    if (direction !== null) return direction === "left" ? "right" : "left";
  }
  return null;
}

export type WholeOwnerArrowTransition =
  | Readonly<{ readonly kind: "select"; readonly owner: WholeOwnerRef }>
  | Readonly<{
      readonly kind: "exit";
      readonly owner: WholeOwnerRef;
      readonly edge: "before" | "after";
    }>;

export function handleWholeOwnerArrow(
  editor: LexicalEditor,
  policies: ReadonlyMap<string, RegisteredDomInlineCaretPolicy>,
  root: HTMLElement | null,
  eventTarget: EventTarget | null,
  direction: "left" | "right",
  onCommit: (transition: WholeOwnerArrowTransition) => void,
): boolean {
  if (root === null || !editor.isEditable() || editor.isComposing()) {
    return false;
  }
  const focusedControl = wholeOwnerSelectionCandidate(
    editor,
    policies,
    eventTarget,
    root,
  );
  const owners = new Map<string, WholeOwnerRef>();
  const outcome = resolveInlineOwnerArrow({
    context: $domWholeArrowContext(editor, policies, root, owners),
    side: direction,
    proposed: { kind: "unproven" },
    focusedControlInContent:
      focusedControl?.insideContent === true &&
      focusedControl.content === "control" &&
      root.ownerDocument.activeElement !== focusedControl.owner,
  });
  if (
    outcome === null ||
    (outcome.kind !== "select-owner" && outcome.kind !== "exit-owner")
  )
    return false;
  const owner = owners.get(outcome.ownerKey);
  if (owner === undefined) return false;
  if (owner.navigationCommand !== undefined) {
    const request = inlineOwnerArrowNavigationRequest(outcome);
    if (
      $dispatchDomOwnerNavigation(editor, owner, request.action, request.origin)
    )
      return true;
  }
  const applied =
    outcome.kind === "select-owner"
      ? $selectDomInlineOwner(owner.nodeKey)
      : $selectAroundDomInlineOwner(owner.nodeKey, outcome.edge);
  if (applied)
    onCommit(
      outcome.kind === "select-owner"
        ? Object.freeze({ kind: "select", owner })
        : Object.freeze({ kind: "exit", owner, edge: outcome.edge }),
    );
  return applied;
}

/**
 * Arrow across a block boundary next to a block-level owner.
 *
 * A block owner occupies its own line, so its before/after structural points
 * are distinct visual stops from the neighbouring blocks' text edges. Canvas
 * derives these stops from line geometry; DOM must not let native movement
 * jump from a neighbouring block straight into owner content (skipping the
 * whole-owner stop) or fall from an owner edge back into its content.
 */
export function $handleDomBlockOwnerArrow(
  editor: LexicalEditor,
  policies: ReadonlyMap<string, RegisteredDomInlineCaretPolicy>,
  root: HTMLElement | null,
  direction: "left" | "right",
  onCommit: (transition: WholeOwnerArrowTransition) => void,
): boolean {
  if (root === null || !editor.isEditable() || editor.isComposing()) {
    return false;
  }
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return false;
  const forward = (direction === "right") !== isDomRtl(root);
  // Text owners expose whole-owner selection only as an explicit stop; a
  // block boundary crossing is such an explicit object stop.
  const blockOwner = (node: LexicalNode | null): WholeOwnerRef | null =>
    ($isElementNode(node) || $isDecoratorNode(node)) && !node.isInline()
      ? wholeOwnerRefForNode(editor, policies, node, true)
      : null;
  const anchor = selection.anchor;
  if (anchor.type === "element") {
    const parent = $getNodeByKey(anchor.key);
    if (!$isElementNode(parent) || parent.isInline()) return false;
    // Leaving an owner edge outward enters the neighbouring block.
    const owner = parent.getChildAtIndex(
      forward ? anchor.offset - 1 : anchor.offset,
    );
    const neighbour = parent.getChildAtIndex(
      forward ? anchor.offset : anchor.offset - 1,
    );
    if (
      blockOwner(owner) === null ||
      !$isElementNode(neighbour) ||
      neighbour.isInline() ||
      blockOwner(neighbour) !== null
    ) {
      return false;
    }
    if (forward) neighbour.selectStart();
    else neighbour.selectEnd();
    return true;
  }
  let block: LexicalNode | null = anchor.getNode();
  while (block !== null && !($isElementNode(block) && !block.isInline())) {
    block = block.getParent();
  }
  if (!$isElementNode(block) || blockOwner(block) !== null) return false;
  const edgeNode = forward
    ? block.getLastDescendant()
    : block.getFirstDescendant();
  if (
    edgeNode === null ||
    edgeNode.getKey() !== anchor.key ||
    anchor.offset !== (forward ? edgeNode.getTextContentSize() : 0)
  ) {
    return false;
  }
  const owner = blockOwner(
    forward ? block.getNextSibling() : block.getPreviousSibling(),
  );
  if (owner === null) return false;
  const edge = forward ? "before" : "after";
  if (!$selectAroundDomInlineOwner(owner.nodeKey, edge)) return false;
  onCommit(Object.freeze({ kind: "exit", owner, edge }));
  return true;
}

/**
 * Whole-owner layer (R12) context: outward sides follow CSS direction — the
 * owner element's for a selected/active owner, the editor root's for an
 * owner reached from the surrounding flow.
 */
function $domWholeArrowContext(
  editor: LexicalEditor,
  policies: ReadonlyMap<string, RegisteredDomInlineCaretPolicy>,
  root: HTMLElement,
  owners: Map<string, WholeOwnerRef>,
): InlineOwnerArrowContext {
  const arrowOwner = (
    ref: WholeOwnerRef,
    directionElement: HTMLElement,
  ): InlineOwnerArrowOwner => {
    owners.set(ref.nodeKey, ref);
    return Object.freeze({
      key: ref.nodeKey,
      content: ref.content,
      ownerSelection: "whole",
      outward: inlineOwnerOutwardSides(!isDomRtl(directionElement)),
    });
  };
  const selection = $getSelection();
  if ($isNodeSelection(selection)) {
    const nodes = selection.getNodes();
    const owner =
      nodes.length === 1
        ? wholeOwnerRefForNode(editor, policies, nodes[0]!)
        : null;
    return owner === null
      ? OTHER_ARROW_CONTEXT
      : Object.freeze({
          kind: "owner-selected",
          owner: arrowOwner(owner, owner.owner),
        });
  }
  if (!$isRangeSelection(selection) || !selection.isCollapsed())
    return OTHER_ARROW_CONTEXT;
  const active = wholeOwnerAncestorForNode(
    editor,
    policies,
    selection.anchor.getNode(),
  );
  if (active !== null)
    return Object.freeze({
      kind: "collapsed",
      wholeOwner: Object.freeze({
        owner: arrowOwner(active, active.owner),
        atFirst: rangeSelectionMatchesOwnerContentEdge(
          selection,
          active,
          "before",
        ),
        atLast: rangeSelectionMatchesOwnerContentEdge(
          selection,
          active,
          "after",
        ),
        textEdge: false,
      }),
    });
  const adjacent = (
    edge: "before" | "after",
  ): InlineOwnerArrowOwner | undefined => {
    const node = $getAdjacentInlineCaretNode(selection.anchor, edge);
    const owner =
      node === null ? null : wholeOwnerRefForNode(editor, policies, node);
    return owner === null ? undefined : arrowOwner(owner, root);
  };
  const next = adjacent("after");
  const previous = adjacent("before");
  return Object.freeze({
    kind: "collapsed",
    ...(next === undefined ? {} : { next }),
    ...(previous === undefined ? {} : { previous }),
  });
}

function wholeOwnerAncestorForNode(
  editor: LexicalEditor,
  policies: ReadonlyMap<string, RegisteredDomInlineCaretPolicy>,
  node: LexicalNode,
): WholeOwnerRef | null {
  let current: LexicalNode | null = node;
  while (current !== null) {
    const owner = wholeOwnerRefForNode(editor, policies, current);
    if (owner !== null) return owner;
    current = current.getParent();
  }
  return null;
}

export function wholeOwnerRefForNode(
  editor: LexicalEditor,
  policies: ReadonlyMap<string, RegisteredDomInlineCaretPolicy>,
  node: LexicalNode,
  explicitSelection = false,
): WholeOwnerRef | null {
  if (!node.isAttached()) return null;
  const owner = editor.getElementByKey(node.getKey());
  if (owner === null) return null;
  const target = getDomInlineCaretOwnerTarget(owner);
  if (target === null || target.nodeKey !== node.getKey()) return null;
  const policy = policies.get(target.policyId);
  if (policy === undefined) return null;
  const access = safelyResolveDomInlineCaretOwnerAccess(
    policy,
    editor,
    target,
    owner,
  );
  if (
    access.status !== "active" ||
    !isWholeOwnerSelectionTarget(access, explicitSelection)
  ) {
    return null;
  }
  return Object.freeze({
    nodeKey: node.getKey(),
    owner,
    target,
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
    ...(access.ownerSelection === undefined
      ? {}
      : { ownerSelection: access.ownerSelection }),
    ...(access.pointerSelection === undefined
      ? {}
      : { pointerSelection: access.pointerSelection }),
  });
}

function isDomRtl(element: HTMLElement): boolean {
  return (
    element.ownerDocument.defaultView?.getComputedStyle(element).direction ===
    "rtl"
  );
}

function $dispatchDomOwnerNavigation(
  editor: LexicalEditor,
  owner: WholeOwnerRef,
  action: InlineOwnerNavigationRequest["action"],
  origin: InlineOwnerNavigationRequest["origin"],
): boolean {
  if (owner.navigationCommand === undefined) return false;
  const content =
    owner.owner.querySelector<HTMLElement>(
      `[${SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE}]`,
    ) ?? owner.owner;
  const rect = content.getBoundingClientRect();
  return editor.dispatchCommand(owner.navigationCommand, {
    nodeKey: owner.nodeKey,
    action,
    origin,
    surface: "dom",
    viewportRect: {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
    },
  });
}

function rangeSelectionMatchesOwnerContentEdge(
  selection: RangeSelection,
  owner: WholeOwnerRef,
  edge: "before" | "after",
): boolean {
  if (owner.content !== "editable") return false;
  const point = $resolveInlineCaretActionPoint(
    { ownerKey: owner.nodeKey, boundaryKey: owner.nodeKey },
    edge === "before" ? "content-first" : "content-last",
  );
  return (
    point !== null &&
    selection.anchor.key === point.key &&
    selection.anchor.offset === point.offset &&
    selection.anchor.type === point.type
  );
}
