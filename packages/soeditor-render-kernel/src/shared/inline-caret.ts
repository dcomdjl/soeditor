/**
 * Surface-neutral selection action for one logical edge of presentation-only
 * inline text.
 *
 * A Surface owns only hit geometry. The product adapter owns which action an
 * edge means, and Lexical remains the only document-selection authority.
 */
export type InlineCaretAction =
  | "preserve"
  | "owner-before"
  | "owner-after"
  | "content-first"
  | "content-last"
  | "presentation-before"
  | "presentation-after";
/** Product-owned single-pointer policy for one source-backed inline owner. */
export type InlineOwnerPointerSelection = "content-nearest";

export type InlineOwnerContentMode = "editable" | "readonly" | "control";

/** A Surface-proven boundary transition, interpreted by the product command. */
export interface InlineOwnerNavigationRequest {
  readonly nodeKey: string;
  readonly action:
    "owner-before" | "owner-after" | "content-first" | "content-last";
  readonly origin: "outside" | "content" | "selection";
  readonly surface: "dom" | "canvas" | "unknown";
  readonly viewportRect?: Readonly<{
    x: number;
    y: number;
    width: number;
    height: number;
  }>;
}

/**
 * Product navigation action for one whole-owner arrow transition. `edge` is
 * the owner edge the caret crosses: the entry edge when arriving from outside,
 * the leaving edge when moving from owner content or an owner selection.
 */
export function inlineOwnerNavigationRequestAction(
  origin: InlineOwnerNavigationRequest["origin"],
  edge: "before" | "after",
): InlineOwnerNavigationRequest["action"] {
  if (origin === "outside") {
    return edge === "before" ? "content-first" : "content-last";
  }
  return edge === "before" ? "owner-before" : "owner-after";
}

/** One shared admission rule; source keys are opaque to the render kernel. */
export function canComposeInlineOwnerRange(input: {
  readonly anchorOwner: string | null;
  readonly focusOwner: string | null;
  readonly touchedOwners: readonly string[];
}): boolean {
  if (
    input.anchorOwner === null &&
    input.focusOwner === null &&
    input.touchedOwners.length === 0
  )
    return true;
  return (
    input.anchorOwner !== null &&
    input.anchorOwner === input.focusOwner &&
    input.touchedOwners.every((key) => key === input.anchorOwner)
  );
}

export type InlineOwnerPointerHit =
  | Readonly<{ readonly kind: "content" }>
  | Readonly<{
      readonly kind: "shell";
      readonly action: InlineCaretAction;
    }>;

/**
 * Surface-neutral result of one pointer press inside a registered inline
 * owner. Surfaces own only geometry and execute this immutable intent.
 */
export type InlineOwnerPointerIntent =
  | Readonly<{ readonly kind: "content" }>
  | Readonly<{ readonly kind: "caret"; readonly action: InlineCaretAction }>
  | Readonly<{ readonly kind: "select-owner" }>
  | Readonly<{ readonly kind: "preserve" }>;

export interface InlineOwnerPointerIntentInput {
  readonly content: InlineOwnerContentMode;
  readonly hit: InlineOwnerPointerHit;
  readonly ownerSelection?: "whole";
  readonly pointerSelection?: InlineOwnerPointerSelection;
}

/**
 * Mutation ownership of one already-resolved inline caret action.
 *
 * This classification is intentionally Surface-neutral. DOM and Canvas may
 * use different native input transports, but they must agree on whether the
 * caret addresses real owner content, surrounding document flow, or no
 * mutable source at all.
 */
export type InlineCaretMutationDomain =
  "none" | "owner-content" | "surrounding-flow";

/**
 * Explicit caret policy for one inline visual part. An omitted `interior`
 * preserves the current caret; products that expose read-only visual caret
 * stops must declare the presentation anchor explicitly.
 */
export interface InlineCaretPartPolicy {
  readonly start: InlineCaretAction;
  readonly interior?: InlineCaretAction;
  readonly end: InlineCaretAction;
}

/**
 * Resolve a Surface-proven part-local UTF-16 caret stop into product semantics.
 *
 * Part identity, DOM elements, Canvas affinity/frame identity and all other
 * geometry authority stay Surface-local. This function is deliberately pure:
 * both DOM and Canvas must feed it only a length/offset they proved using their
 * own shaping geometry.
 */
/**
 * Caret part identity of an owner's own value. Its edges are content-first and
 * content-last; decoration policies never claim the seam between a decoration
 * and the value, so stops at that seam always address this part.
 */
export const INLINE_VALUE_EDGE_PART_ID = "value-edge";
export const INLINE_VALUE_EDGE_POLICY: InlineCaretPartPolicy = Object.freeze({
  start: "content-first",
  end: "content-last",
});

export function resolveInlineCaretActionAtOffset(
  policy: InlineCaretPartPolicy,
  textLength: number,
  localOffset: number,
): InlineCaretAction | null {
  if (
    !Number.isSafeInteger(textLength) ||
    textLength <= 0 ||
    !Number.isSafeInteger(localOffset) ||
    localOffset < 0 ||
    localOffset > textLength
  ) {
    return null;
  }
  return localOffset === 0
    ? policy.start
    : localOffset === textLength
      ? policy.end
      : (policy.interior ?? "preserve");
}

/**
 * Unique semantic reducer for pointer selection inside an inline owner.
 * Geometry stays Surface-owned; selection semantics do not.
 */
export function resolveInlineOwnerPointerIntent(
  input: InlineOwnerPointerIntentInput,
): InlineOwnerPointerIntent {
  if (input.hit.kind === "content") {
    if (input.content === "editable" || input.content === "readonly") {
      return Object.freeze({ kind: "content" });
    }
    return input.ownerSelection === "whole"
      ? Object.freeze({ kind: "select-owner" })
      : Object.freeze({ kind: "content" });
  }

  if (
    input.pointerSelection === "content-nearest" &&
    input.content !== "control"
  ) {
    const action = nearestContentAction(input.hit.action);
    return action === "preserve"
      ? Object.freeze({ kind: "preserve" })
      : Object.freeze({ kind: "caret", action });
  }

  // An explicit surrounding-flow boundary is an insertion point even when
  // the owner's content uses whole-object selection. Object navigation must
  // not swallow the product's before/after caret contract.
  if (
    input.hit.action === "owner-before" ||
    input.hit.action === "owner-after"
  ) {
    return Object.freeze({ kind: "caret", action: input.hit.action });
  }
  if (input.ownerSelection === "whole") {
    return Object.freeze({ kind: "select-owner" });
  }
  return input.hit.action === "preserve"
    ? Object.freeze({ kind: "preserve" })
    : Object.freeze({ kind: "caret", action: input.hit.action });
}

function nearestContentAction(action: InlineCaretAction): InlineCaretAction {
  switch (action) {
    case "owner-before":
    case "presentation-before":
    case "content-first":
      return "content-first";
    case "owner-after":
    case "presentation-after":
    case "content-last":
      return "content-last";
    case "preserve":
      return "preserve";
  }
}

export function isPresentationInlineCaretAction(
  action: InlineCaretAction,
): action is "presentation-before" | "presentation-after" {
  return action === "presentation-before" || action === "presentation-after";
}

export function inlineCaretMutationDomain(
  action: InlineCaretAction,
): InlineCaretMutationDomain {
  switch (action) {
    case "content-first":
    case "content-last":
      return "owner-content";
    case "owner-before":
    case "owner-after":
      return "surrounding-flow";
    case "preserve":
    case "presentation-before":
    case "presentation-after":
      return "none";
  }
}

export function isInlineCaretAction(
  value: unknown,
): value is InlineCaretAction {
  return (
    value === "preserve" ||
    value === "owner-before" ||
    value === "owner-after" ||
    value === "content-first" ||
    value === "content-last" ||
    value === "presentation-before" ||
    value === "presentation-after"
  );
}

/**
 * Whether a NodeSelection of this owner means "the whole owner is selected".
 * `explicit` is true for an existing NodeSelection that names the owner; an
 * owner reached by navigation only qualifies through `ownerSelection`.
 */
export function isWholeOwnerSelectionTarget(
  owner: {
    readonly ownerSelection?: "whole";
    readonly nodeSelection?: "whole";
  },
  explicit: boolean,
): boolean {
  return (
    owner.ownerSelection === "whole" ||
    (explicit && owner.nodeSelection === "whole")
  );
}

/** Outcome of one collapsed character deletion across a source-free part. */
export type InlineShellDeletion = "content-first" | "content-last" | "keep";

/**
 * Collapsed character deletion that would consume one whole source-free shell
 * part, starting at the part edge the caret rests on. Shell text is never
 * source: entering an owner from the surrounding flow moves the caret into
 * the owner content edge, and leaving owner content keeps the caret, so a
 * deletion can neither remove presentation text nor escape the owner.
 * `null` means the part policy does not separate flow from owner content.
 */
export function resolveInlineShellDeletion(
  policy: InlineCaretPartPolicy,
  direction: "backward" | "forward",
): InlineShellDeletion | null {
  const origin = direction === "backward" ? policy.end : policy.start;
  const target = direction === "backward" ? policy.start : policy.end;
  const from = inlineCaretMutationDomain(origin);
  const to = inlineCaretMutationDomain(target);
  if (
    from === "surrounding-flow" &&
    (target === "content-first" || target === "content-last")
  ) {
    return target;
  }
  return from === "owner-content" && to === "surrounding-flow" ? "keep" : null;
}
