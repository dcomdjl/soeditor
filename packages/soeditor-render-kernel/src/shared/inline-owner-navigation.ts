import {
  inlineOwnerNavigationRequestAction,
  type InlineOwnerContentMode,
  type InlineOwnerNavigationRequest,
} from "./inline-caret.js";
import type { InlineCaretPhysicalSide } from "./inline-caret-stops.js";

/**
 * Surface-neutral horizontal Arrow rules for inline owners (R12 whole-owner
 * selection and R13 `contentNavigation: "text"` content edges).
 *
 * Engines own geometry and Lexical reads: they normalize the current caret
 * into {@link InlineOwnerArrowContext} and execute the returned outcome. The
 * rules themselves are written once here. Plain text movement stays native to
 * each engine and is never decided by this reducer.
 */

export type InlineOwnerLogicalEdge = "before" | "after";

export type InlineOwnerEdgeAction = InlineOwnerNavigationRequest["action"];

/**
 * Physical direction that leaves the owner through each logical edge, as
 * proven by engine geometry. `null` means the engine cannot prove it.
 */
export interface InlineOwnerOutwardSides {
  readonly before: InlineCaretPhysicalSide | null;
  readonly after: InlineCaretPhysicalSide | null;
}

/** Engine-normalized owner traits relevant to Arrow navigation. */
export interface InlineOwnerArrowOwner {
  readonly key: string;
  readonly content: InlineOwnerContentMode;
  readonly contentNavigation?: "text";
  readonly ownerSelection?: "whole";
  readonly outward: InlineOwnerOutwardSides;
}

/** A collapsed caret inside one owner's real content. */
export interface InlineOwnerContentCaret {
  readonly owner: InlineOwnerArrowOwner;
  /** The caret equals the owner's resolved content-first point. */
  readonly atFirst: boolean;
  /** The caret equals the owner's resolved content-last point. */
  readonly atLast: boolean;
  /** Content edges are text points of non-empty content (a grapheme lies inward). */
  readonly textEdge: boolean;
  /**
   * Engine-proven shell action found outward of a content edge (DOM bidi
   * shell probe). Overrides the default owner edge of that exit.
   */
  readonly shellExit?: Readonly<{
    readonly before?: "owner-before" | "owner-after";
    readonly after?: "owner-before" | "owner-after";
  }>;
}

export type InlineOwnerArrowContext =
  /** NodeSelection of exactly one registered owner. */
  | Readonly<{
      readonly kind: "owner-selected";
      readonly owner: InlineOwnerArrowOwner;
    }>
  /** Collapsed RangeSelection. */
  | Readonly<{
      readonly kind: "collapsed";
      /** Nearest `contentNavigation: "text"` ancestor of the caret. */
      readonly textOwner?: InlineOwnerContentCaret;
      /** Nearest `ownerSelection: "whole"` ancestor of the caret. */
      readonly wholeOwner?: InlineOwnerContentCaret;
      /** Owner node immediately before the caret (caret on its after edge). */
      readonly previous?: InlineOwnerArrowOwner;
      /** Owner node immediately after the caret (caret on its before edge). */
      readonly next?: InlineOwnerArrowOwner;
    }>
  /** Expanded ranges, other selections: no inline owner rule applies. */
  | Readonly<{ readonly kind: "other" }>;

/** Whether the engine can prove the next native step (DOM glyph probe, Canvas target). */
export type InlineOwnerProposedMove =
  | Readonly<{ readonly kind: "proven" }>
  | Readonly<{ readonly kind: "unproven" }>;

export type InlineOwnerArrowOutcome =
  /** Whole-owner selection (product command action via {@link inlineOwnerArrowNavigationRequest}). */
  | Readonly<{
      readonly kind: "select-owner";
      readonly ownerKey: string;
      readonly origin: "outside" | "content";
      /** Entry edge from outside, leaving edge from content. */
      readonly edge: InlineOwnerLogicalEdge;
    }>
  /** Collapse a selected whole owner on one edge. */
  | Readonly<{
      readonly kind: "exit-owner";
      readonly ownerKey: string;
      readonly edge: InlineOwnerLogicalEdge;
    }>
  /** Apply one owner caret action (text content navigation). */
  | Readonly<{
      readonly kind: "action";
      readonly ownerKey: string;
      readonly action: InlineOwnerEdgeAction;
      readonly origin: InlineOwnerNavigationRequest["origin"];
    }>
  /**
   * The engine performs its own physical movement. `content-inward` steps one
   * grapheme inward from a content edge; `content-interior` is ordinary
   * movement inside owner content.
   */
  | Readonly<{
      readonly kind: "native";
      readonly ownerKey: string;
      readonly step: "content-inward" | "content-interior";
    }>
  /** Consume the key without moving. */
  | Readonly<{ readonly kind: "blocked" }>;

export interface InlineOwnerArrowInput {
  readonly context: InlineOwnerArrowContext;
  readonly side: InlineCaretPhysicalSide;
  readonly proposed: InlineOwnerProposedMove;
  /** A focused control inside a control owner keeps its own Arrow keys. */
  readonly focusedControlInContent?: boolean;
}

/** Logical owner edge reached by moving toward `side`. */
export function logicalEdgeForSide(
  beforeIsLeft: boolean,
  side: InlineCaretPhysicalSide,
): InlineOwnerLogicalEdge {
  return (side === "left") === beforeIsLeft ? "before" : "after";
}

/** Outward sides of an owner whose before edge lies on the left iff `beforeIsLeft`. */
export function inlineOwnerOutwardSides(
  beforeIsLeft: boolean,
): InlineOwnerOutwardSides {
  return beforeIsLeft
    ? Object.freeze({ before: "left", after: "right" })
    : Object.freeze({ before: "right", after: "left" });
}

/**
 * Resolve one unmodified ArrowLeft/ArrowRight against inline owners.
 * `null` means no inline owner rule applies (plain engine navigation).
 *
 * Text content navigation wins over whole-owner selection: an owner that
 * declares `contentNavigation: "text"` is entered and left through its
 * content edges and only a NodeSelection of it is exited as an object.
 */
export function resolveInlineOwnerArrow(
  input: InlineOwnerArrowInput,
): InlineOwnerArrowOutcome | null {
  return (
    resolveTextContentArrow(input) ??
    (input.focusedControlInContent === true
      ? null
      : resolveWholeOwnerArrow(input))
  );
}

/** Product navigation request for one select/exit/action outcome. */
export function inlineOwnerArrowNavigationRequest(
  outcome: Extract<
    InlineOwnerArrowOutcome,
    { kind: "select-owner" | "exit-owner" | "action" }
  >,
): Pick<InlineOwnerNavigationRequest, "action" | "origin"> {
  switch (outcome.kind) {
    case "action":
      return Object.freeze({ action: outcome.action, origin: outcome.origin });
    case "exit-owner":
      return Object.freeze({
        action: inlineOwnerNavigationRequestAction("selection", outcome.edge),
        origin: "selection",
      });
    case "select-owner":
      return Object.freeze({
        action: inlineOwnerNavigationRequestAction(
          outcome.origin,
          outcome.edge,
        ),
        origin: outcome.origin,
      });
  }
}

const EDGES = ["before", "after"] as const;

function resolveTextContentArrow({
  context,
  side,
  proposed,
}: InlineOwnerArrowInput): InlineOwnerArrowOutcome | null {
  if (context.kind === "owner-selected") {
    const owner = context.owner;
    if (owner.contentNavigation !== "text") return null;
    for (const edge of EDGES) {
      if (owner.outward[edge] === side)
        return action(owner, ownerEdgeAction(edge), "selection");
    }
    return BLOCKED;
  }
  if (context.kind !== "collapsed") return null;
  const content = context.textOwner;
  if (content !== undefined) {
    const owner = content.owner;
    for (const edge of EDGES) {
      if (!(edge === "before" ? content.atFirst : content.atLast)) continue;
      const outward = owner.outward[edge];
      if (outward === null) return BLOCKED;
      if (outward === side)
        return action(
          owner,
          content.shellExit?.[edge] ?? ownerEdgeAction(edge),
          "content",
        );
      if (content.textEdge)
        return proposed.kind === "proven"
          ? Object.freeze({
              kind: "native",
              ownerKey: owner.key,
              step: "content-inward",
            })
          : BLOCKED;
    }
    return Object.freeze({
      kind: "native",
      ownerKey: owner.key,
      step: "content-interior",
    });
  }
  // The caret touches the edge of an adjacent owner: entering it lands on
  // the matching content edge instead of any shell/presentation stop.
  for (const [owner, edge] of [
    [context.next, "before"],
    [context.previous, "after"],
  ] as const) {
    if (owner?.contentNavigation !== "text") continue;
    const outward = owner.outward[edge];
    if (outward === null) return BLOCKED;
    if (outward !== side)
      return action(
        owner,
        edge === "before" ? "content-first" : "content-last",
        "outside",
      );
  }
  return null;
}

function resolveWholeOwnerArrow({
  context,
  side,
}: InlineOwnerArrowInput): InlineOwnerArrowOutcome | null {
  if (context.kind === "owner-selected") {
    const owner = context.owner;
    if (owner.ownerSelection !== "whole") return null;
    const edge = movingEdge(owner, side);
    return edge === null
      ? BLOCKED
      : Object.freeze({ kind: "exit-owner", ownerKey: owner.key, edge });
  }
  if (context.kind !== "collapsed") return null;
  const content = context.wholeOwner;
  if (content !== undefined) {
    const edge = movingEdge(content.owner, side);
    if (
      edge === null ||
      content.owner.content !== "editable" ||
      !(edge === "before" ? content.atFirst : content.atLast)
    )
      return null;
    return Object.freeze({
      kind: "select-owner",
      ownerKey: content.owner.key,
      origin: "content",
      edge,
    });
  }
  for (const [owner, edge] of [
    [context.next, "before"],
    [context.previous, "after"],
  ] as const) {
    if (owner?.ownerSelection !== "whole") continue;
    const outward = owner.outward[edge];
    if (outward !== null && outward !== side)
      return Object.freeze({
        kind: "select-owner",
        ownerKey: owner.key,
        origin: "outside",
        edge,
      });
  }
  return null;
}

function movingEdge(
  owner: InlineOwnerArrowOwner,
  side: InlineCaretPhysicalSide,
): InlineOwnerLogicalEdge | null {
  return owner.outward.before === side
    ? "before"
    : owner.outward.after === side
      ? "after"
      : null;
}

function ownerEdgeAction(
  edge: InlineOwnerLogicalEdge,
): "owner-before" | "owner-after" {
  return edge === "before" ? "owner-before" : "owner-after";
}

function action(
  owner: InlineOwnerArrowOwner,
  value: InlineOwnerEdgeAction,
  origin: InlineOwnerNavigationRequest["origin"],
): InlineOwnerArrowOutcome {
  return Object.freeze({
    kind: "action",
    ownerKey: owner.key,
    action: value,
    origin,
  });
}

const BLOCKED: InlineOwnerArrowOutcome = Object.freeze({ kind: "blocked" });
