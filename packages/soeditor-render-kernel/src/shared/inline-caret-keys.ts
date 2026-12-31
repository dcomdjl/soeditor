/**
 * Surface-neutral key table for inline caret states (R11 presentation lock,
 * R16/R17 boundary restore, R20 owner-selected mutation lock).
 *
 * Engines own event transport (preventDefault, native input, command
 * dispatch); the classification of a key is written once here.
 */

export interface InlineCaretKeyInput {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  /** `KeyboardEvent.getModifierState("AltGraph")`. */
  readonly altGraph?: boolean;
}

/** Inline caret authority active when the key arrives. */
export interface InlineCaretKeyState {
  /** A source-free presentation caret stop is the visible caret. */
  readonly presentation: boolean;
  /** A whole inline owner is selected as an object. */
  readonly ownerSelected?: boolean;
  /** The selection touches readonly inline owner content. */
  readonly readonlyTouched?: boolean;
  /** A structural owner-boundary caret lease is resting (DOM native caret). */
  readonly boundaryLease?: boolean;
}

export type InlineCaretKeyDecision =
  /** No inline caret rule: default engine handling. */
  | "pass"
  /** Drop presentation/boundary authority, then default engine handling. */
  | "release-and-pass"
  /** Walk presentation grapheme stops horizontally. */
  | "walk-presentation"
  /** Consume the key without moving or mutating. */
  | "consume"
  /** Prevent native mutation; navigation/commands continue. */
  | "block-mutation"
  /** Restore the boundary caret, release it, then dispatch the editing command. */
  | "restore-and-dispatch"
  /** Restore the boundary caret and release its authority before default handling. */
  | "restore-and-release"
  /** Restore the boundary caret but keep its authority (clipboard, text input). */
  | "restore";

const MODIFIER_ONLY_KEYS: ReadonlySet<string> = new Set([
  "Shift",
  "Control",
  "Alt",
  "Meta",
  "AltGraph",
  "CapsLock",
]);

/** Keys that may insert text or start composition at the current caret. */
export function isTextProducingKey(input: InlineCaretKeyInput): boolean {
  return (
    input.key.length === 1 ||
    input.key === "Dead" ||
    input.key === "Process" ||
    input.key === "Unidentified"
  );
}

/** Arrow/Home/End/PageUp/PageDown: keys an engine uses to move the caret. */
export function isCaretNavigationKey(input: InlineCaretKeyInput): boolean {
  return (
    input.key.startsWith("Arrow") ||
    input.key === "Home" ||
    input.key === "End" ||
    input.key === "PageUp" ||
    input.key === "PageDown"
  );
}

/** Keys that would mutate source at the caret (shortcuts excluded). */
export function isInlineCaretMutationKey(input: InlineCaretKeyInput): boolean {
  if (
    input.key === "Backspace" ||
    input.key === "Delete" ||
    input.key === "Enter"
  )
    return true;
  if (input.altGraph !== true && (input.ctrlKey || input.metaKey)) return false;
  return isTextProducingKey(input);
}

/** Classify one keydown against the active inline caret state, in DOM order. */
export function classifyInlineCaretKey(
  input: InlineCaretKeyInput,
  state: InlineCaretKeyState,
): InlineCaretKeyDecision {
  if (input.key === "Escape") return "release-and-pass";
  if (MODIFIER_ONLY_KEYS.has(input.key)) return "pass";
  const shortcut = input.altGraph !== true && (input.ctrlKey || input.metaKey);
  const lower = input.key.toLowerCase();
  if (state.presentation) {
    if (shortcut) {
      // Paste/cut have no source range at a read-only presentation stop.
      return lower === "v" || lower === "x" ? "consume" : "release-and-pass";
    }
    if (input.key === "Tab") return "release-and-pass";
    if (
      (input.key === "ArrowLeft" || input.key === "ArrowRight") &&
      !input.shiftKey &&
      !input.altKey
    )
      return "walk-presentation";
    return isCaretNavigationKey(input) ||
      input.key === "Enter" ||
      input.key === "Backspace" ||
      input.key === "Delete" ||
      isTextProducingKey(input)
      ? "consume"
      : "pass";
  }
  const mutation = isInlineCaretMutationKey(input);
  if (
    mutation &&
    input.key !== "Backspace" &&
    input.key !== "Delete" &&
    state.ownerSelected === true
  )
    return "block-mutation";
  if (mutation && state.readonlyTouched === true) return "block-mutation";
  if (state.boundaryLease !== true) return "pass";
  if (
    input.key === "Enter" ||
    input.key === "Backspace" ||
    input.key === "Delete"
  )
    return "restore-and-dispatch";
  if (shortcut)
    return lower === "c" || lower === "x" || lower === "v"
      ? "restore"
      : "restore-and-release";
  if (input.key === "Tab" || isCaretNavigationKey(input))
    return "restore-and-release";
  if (isTextProducingKey(input)) return "restore";
  return "pass";
}
