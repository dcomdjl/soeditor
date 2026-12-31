import {
  $createNodeSelection,
  $createRangeSelection,
  $getNodeByKey,
  $getSelection,
  $isRangeSelection,
  $isElementNode,
  $isNodeSelection,
  $isTextNode,
  $setSelection,
  DELETE_CHARACTER_COMMAND,
  DELETE_WORD_COMMAND,
  REMOVE_TEXT_COMMAND,
  type LexicalEditor,
} from "lexical";

import type { AcceptedCanvasFrame } from "../frame.js";
import {
  readCanvasDeletionIntent,
  type CanvasDeletePoint,
  type CanvasDeletionIntent,
} from "../selection/deletion-intent.js";
import { dispatchHeadlessDeletionCommandFromFrame } from "../selection/headless-selection.js";
import type {
  CanvasDeleteDirection,
  CanvasDeleteGranularity,
} from "../selection/navigation.js";

type CanvasMaterializedDeletionIntent = Extract<
  CanvasDeletionIntent,
  { readonly kind: "range" | "nodes" }
>;

interface AcceptedCanvasDeletionKernelDeps {
  readonly editor: LexicalEditor;
  readonly acquireFrame: () => AcceptedCanvasFrame | null;
  readonly isFrameCurrent: (frame: AcceptedCanvasFrame) => boolean;
  readonly canMutateFrameSelection: (frame: AcceptedCanvasFrame) => boolean;
  readonly onHandled: () => void;
}

/**
 * A command policy may move the selection and leave default deletion pending.
 * Continue only with a newly accepted selection over the exact same source and
 * presentation artifacts; changed source, Surface geometry or adapters stop it.
 */
export function acquireCanvasDeletionContinuationFrame(
  frame: AcceptedCanvasFrame,
  deps: Readonly<{
    readonly isFrameCurrent: (frame: AcceptedCanvasFrame) => boolean;
    readonly acquireFrame: () => AcceptedCanvasFrame | null;
  }>,
): AcceptedCanvasFrame | null {
  if (deps.isFrameCurrent(frame)) return frame;
  const current = deps.acquireFrame();
  return current !== null &&
    deps.isFrameCurrent(current) &&
    current.formalLayout === frame.formalLayout &&
    current.presentedLayout === frame.presentedLayout &&
    current.geometryRevision === frame.geometryRevision &&
    current.adapterRevision === frame.adapterRevision
    ? current
    : null;
}

export function readAcceptedCanvasDeletionIntent(
  frame: AcceptedCanvasFrame,
  direction: CanvasDeleteDirection,
  granularity: CanvasDeleteGranularity,
): CanvasDeletionIntent | null {
  return readCanvasDeletionIntent(
    frame.editorState,
    frame.formalLayout,
    direction,
    granularity,
  );
}

/**
 * Route one deletion exclusively from the supplied AcceptedFrame. The kernel
 * is state-free: currentness, mutation scope, and transient cleanup remain
 * explicit lifecycle dependencies of the orchestrator.
 */
export function dispatchCanvasDeletionFromAcceptedFrame(
  deps: AcceptedCanvasDeletionKernelDeps,
  frame: AcceptedCanvasFrame,
  direction: CanvasDeleteDirection,
  granularity: CanvasDeleteGranularity,
  updateTag?: string,
): boolean {
  if (!deps.isFrameCurrent(frame)) return false;
  if (!deps.canMutateFrameSelection(frame)) return true;
  const handled = dispatchHeadlessDeletionCommandFromFrame(
    deps.editor,
    frame,
    granularity === "word" ? DELETE_WORD_COMMAND : DELETE_CHARACTER_COMMAND,
    direction === "backward",
  );
  if (handled !== false) {
    if (handled === true) deps.onHandled();
    return true;
  }
  const current = acquireCanvasDeletionContinuationFrame(frame, deps);
  return current === null
    ? true
    : continueCanvasDeletionFromAcceptedFrame(
        deps,
        current,
        direction,
        granularity,
        updateTag,
      );
}

/** Complete default deletion after its standard key/delete/cut policies ran. */
export function continueCanvasDeletionFromAcceptedFrame(
  deps: AcceptedCanvasDeletionKernelDeps,
  frame: AcceptedCanvasFrame,
  direction: CanvasDeleteDirection,
  granularity: CanvasDeleteGranularity,
  updateTag?: string,
  precomputedIntent?: CanvasDeletionIntent | null,
): boolean {
  if (!deps.isFrameCurrent(frame)) {
    return false;
  }
  if (!deps.canMutateFrameSelection(frame)) {
    return true;
  }
  const intent =
    precomputedIntent === undefined
      ? readAcceptedCanvasDeletionIntent(frame, direction, granularity)
      : precomputedIntent;
  if (intent === null) {
    return false;
  }
  if (intent.kind === "blocked") {
    return true;
  }
  if (intent.kind === "caret") {
    const handled = moveAcceptedDeletionCaret(
      deps.editor,
      frame,
      intent.point,
      updateTag,
    );
    if (handled) deps.onHandled();
    return handled;
  }
  if (intent.kind === "structural") {
    const handled = completeAcceptedStructuralDeletion(
      deps.editor,
      frame,
      intent,
      updateTag,
    );
    if (handled) deps.onHandled();
    return handled;
  }
  if (!deps.isFrameCurrent(frame)) {
    return false;
  }
  const handled = dispatchAcceptedCanvasDeletion(
    deps.editor,
    intent,
    updateTag,
  );
  if (handled) {
    deps.onHandled();
  }
  return handled;
}

/** A shell-crossing deletion only moves the caret to the owner content edge. */
function moveAcceptedDeletionCaret(
  editor: LexicalEditor,
  frame: AcceptedCanvasFrame,
  point: CanvasDeletePoint,
  updateTag?: string,
): boolean {
  editor.update(
    () => {
      if (
        !editor.isEditable() ||
        editor.getEditorState() !== frame.editorState
      ) {
        return;
      }
      const selection = $createRangeSelection();
      if (
        setAcceptedDeletePoint(selection.anchor, point) &&
        setAcceptedDeletePoint(selection.focus, point)
      ) {
        $setSelection(selection);
      }
    },
    { discrete: true, ...(updateTag === undefined ? {} : { tag: updateTag }) },
  );
  editor.read(() => undefined);
  return true;
}

/** The already-approved structural default remains Lexical's model operation. */
function completeAcceptedStructuralDeletion(
  editor: LexicalEditor,
  frame: AcceptedCanvasFrame,
  intent: Extract<CanvasDeletionIntent, { kind: "structural" }>,
  updateTag?: string,
): boolean {
  let handled = false;
  editor.update(
    () => {
      if (
        !editor.isEditable() ||
        editor.getEditorState() !== frame.editorState
      ) {
        handled = true;
        return;
      }
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) {
        handled = true;
        return;
      }
      if (intent.granularity === "word")
        selection.deleteWord(intent.direction === "backward");
      else selection.deleteCharacter(intent.direction === "backward");
      handled = true;
    },
    { discrete: true, ...(updateTag === undefined ? {} : { tag: updateTag }) },
  );
  if (handled) editor.read(() => undefined);
  return handled;
}

/**
 * Materialize the Canvas-owned branches of one accepted deletion intent.
 * Collapsed cross-block deletion never reaches this function: its policies
 * already ran and its model-owned default stays on Lexical RangeSelection.
 */
export function dispatchAcceptedCanvasDeletion(
  editor: LexicalEditor,
  deletion: CanvasMaterializedDeletionIntent,
  updateTag?: string,
): boolean {
  let handled = false;
  editor.update(
    () => {
      if (!editor.isEditable()) {
        handled = true;
        return;
      }
      const selection = createAcceptedDeletionSelection(deletion);
      if (selection === null) {
        // A stale accepted frame must never fall through to a destructive
        // browser or lower-level fallback.
        handled = true;
        return;
      }
      $setSelection(selection);
      handled = editor.dispatchCommand(REMOVE_TEXT_COMMAND, null);
      if (!handled && $isNodeSelection(selection)) {
        selection.deleteNodes();
        handled = true;
      }
    },
    {
      discrete: true,
      ...(updateTag === undefined ? {} : { tag: updateTag }),
    },
  );
  if (handled) {
    editor.read(() => undefined);
  }
  return handled;
}

function createAcceptedDeletionSelection(
  deletion: CanvasMaterializedDeletionIntent,
) {
  if (deletion.kind === "nodes") {
    const nodes = deletion.nodes.map(({ key, type }) => {
      const node = $getNodeByKey(key);
      return node !== null &&
        node.getType() === type &&
        node.getParent() !== null
        ? node
        : null;
    });
    if (nodes.length === 0 || nodes.some((node) => node === null)) {
      return null;
    }
    const selection = $createNodeSelection();
    for (const node of nodes) {
      if (node === null) {
        return null;
      }
      selection.add(node.getKey());
    }
    return selection;
  }

  const selection = $createRangeSelection();
  if (
    !setAcceptedDeletePoint(selection.anchor, deletion.anchor) ||
    !setAcceptedDeletePoint(selection.focus, deletion.focus)
  ) {
    return null;
  }
  selection.setFormat(deletion.format);
  selection.setStyle(deletion.style);
  return selection;
}

function setAcceptedDeletePoint(
  point: ReturnType<typeof $createRangeSelection>["anchor"],
  value: CanvasDeletePoint,
): boolean {
  const node = $getNodeByKey(value.key);
  if (value.type === "text") {
    if (
      !$isTextNode(node) ||
      !Number.isInteger(value.offset) ||
      value.offset < 0 ||
      value.offset > node.getTextContentSize()
    ) {
      return false;
    }
  } else if (
    !$isElementNode(node) ||
    !Number.isInteger(value.offset) ||
    value.offset < 0 ||
    value.offset > node.getChildrenSize()
  ) {
    return false;
  }
  point.set(value.key, value.offset, value.type);
  return true;
}
