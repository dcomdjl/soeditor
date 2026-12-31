import type { LexicalEditor, LexicalCommand } from "lexical";
import type { InlineOwnerNavigationRequest } from "@soeditor/render-kernel";

export const SOEDITOR_INLINE_CARET_PART_ATTRIBUTE =
  "data-soeditor-inline-caret-part";
export const SOEDITOR_INLINE_CARET_START_ATTRIBUTE =
  "data-soeditor-inline-caret-start";
export const SOEDITOR_INLINE_CARET_INTERIOR_ATTRIBUTE =
  "data-soeditor-inline-caret-interior";
export const SOEDITOR_INLINE_CARET_END_ATTRIBUTE =
  "data-soeditor-inline-caret-end";
export const SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE =
  "data-soeditor-inline-caret-content";
export const SOEDITOR_INLINE_CARET_BOUNDARY_INDICATOR_ATTRIBUTE =
  "data-soeditor-inline-caret-boundary-indicator";
export const SOEDITOR_INLINE_OWNER_SELECTED_ATTRIBUTE =
  "data-soeditor-inline-owner-selected";

export interface DomInlineCaretOwnerTarget {
  readonly policyId: string;
  readonly nodeKey: string;
  readonly instanceId: string;
}

export interface DomInlineCaretPartBoundaryTarget {
  readonly nodeKey: string;
}

/**
 * Product-owned access snapshot for one live inline owner.
 *
 * `content` governs only source owned by the inline node itself. Structural
 * owner-before/owner-after boundaries belong to the surrounding Lexical flow
 * and remain governed by live topology + editor editability, not by this
 * content flag.
 */
export type DomInlineCaretOwnerAccess =
  | Readonly<{ readonly status: "inactive" }>
  | Readonly<{
      readonly status: "active";
      readonly content: "editable" | "readonly" | "control";
      /** Explicit object selection is painted and cannot be replaced by typing. */
      readonly nodeSelection?: "whole";
      readonly navigationCommand?: LexicalCommand<InlineOwnerNavigationRequest>;
      readonly contentActive?: boolean;
      /**
       * A selected whole owner offers every key to its navigation command
       * (`KEY_DOWN_COMMAND`) before the Surface's own key classification, so a
       * product can bind activation keys (Enter, Space, Escape) without owning
       * the content.
       */
      readonly keyCommand?: boolean;
      /** Native committed text goes through Lexical's controlled-insertion command. */
      readonly textInput?: "controlled";
      /** Physical Arrow navigation uses the Surface's real content geometry. */
      readonly contentNavigation?: "text";
      /** Native IME replacement must remain within one real content owner. */
      readonly compositionScope?: "owner";
      /** Select the whole owner before document navigation crosses its shell. */
      readonly ownerSelection?: "whole";
      /** Map pointer presses on source-free shell text to real content edges. */
      readonly pointerSelection?: "content-nearest";
    }>;

/** Product-owned live identity/access resolver for one inline owner. */
export interface DomInlineCaretPolicy {
  readonly id: string;
  resolveOwnerAccess(
    editor: LexicalEditor,
    target: DomInlineCaretOwnerTarget,
    ownerElement: HTMLElement,
  ): DomInlineCaretOwnerAccess;
  /** Pure validation of a complete, formally committed source value. */
  validateTextContent?(
    editor: LexicalEditor,
    target: DomInlineCaretOwnerTarget,
    candidate: string,
  ): boolean;
}

const ownerTargets = new WeakMap<HTMLElement, DomInlineCaretOwnerTarget>();
const partBoundaryTargets = new WeakMap<
  HTMLElement,
  DomInlineCaretPartBoundaryTarget
>();

/**
 * Register internal owner identity without leaking Lexical keys into markup.
 */
export function setDomInlineCaretOwnerTarget(
  element: HTMLElement,
  target: DomInlineCaretOwnerTarget | null,
): void {
  if (target === null) {
    ownerTargets.delete(element);
    return;
  }
  const policyId = target.policyId;
  const nodeKey = target.nodeKey;
  const instanceId = target.instanceId;
  assertDomInlineCaretPolicyId(policyId);
  if (typeof nodeKey !== "string" || nodeKey.length === 0) {
    throw new TypeError(
      "Dom inline caret owner target requires a non-empty nodeKey",
    );
  }
  if (typeof instanceId !== "string" || instanceId.length === 0) {
    throw new TypeError(
      "Dom inline caret owner target requires a non-empty instanceId",
    );
  }
  ownerTargets.set(element, Object.freeze({ policyId, nodeKey, instanceId }));
}

export function getDomInlineCaretOwnerTarget(
  element: HTMLElement,
): DomInlineCaretOwnerTarget | null {
  return ownerTargets.get(element) ?? null;
}

export function hasDomInlineCaretOwnerTarget(element: HTMLElement): boolean {
  return ownerTargets.has(element);
}

/** Listener-free registry lookup shared by native hit and boundary geometry. */
export function registeredDomInlineCaretOwnerAncestor(
  element: HTMLElement | null | undefined,
): HTMLElement | null {
  let current: HTMLElement | null = element ?? null;
  while (current !== null) {
    if (hasDomInlineCaretOwnerTarget(current)) return current;
    current = current.parentElement;
  }
  return null;
}

/**
 * Register the live Lexical node whose before/after structural edge one DOM
 * caret part targets. The identity stays in a DOM-Surface-owned WeakMap and
 * never enters HTML markup. Products may point at the inline owner itself or
 * one attached ancestor, mirroring CanvasInlineDecoration.node-boundary
 * semantics.
 */
export function setDomInlineCaretPartBoundaryTarget(
  element: HTMLElement,
  target: DomInlineCaretPartBoundaryTarget,
): void {
  const nodeKey = target.nodeKey;
  if (typeof nodeKey !== "string" || nodeKey.length === 0) {
    throw new TypeError(
      "Dom inline caret part boundary target requires a non-empty nodeKey",
    );
  }
  partBoundaryTargets.set(element, Object.freeze({ nodeKey }));
}

export function getDomInlineCaretPartBoundaryTarget(
  element: HTMLElement,
): DomInlineCaretPartBoundaryTarget | null {
  return partBoundaryTargets.get(element) ?? null;
}

export function assertDomInlineCaretPolicyId(
  policyId: unknown,
): asserts policyId is string {
  if (
    typeof policyId !== "string" ||
    policyId.length === 0 ||
    policyId.trim() !== policyId
  ) {
    throw new TypeError(
      "Dom inline caret policy id must be a non-empty trimmed string",
    );
  }
}
