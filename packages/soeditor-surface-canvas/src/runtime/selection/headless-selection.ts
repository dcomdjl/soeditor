import {
  $createParagraphNode,
  $createRangeSelection,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isNodeSelection,
  $isParagraphNode,
  $isRangeSelection,
  $setSelection,
  COMMAND_PRIORITY_BEFORE_EDITOR,
  CONTROLLED_TEXT_INSERTION_COMMAND,
  DELETE_CHARACTER_COMMAND,
  type LexicalCommand,
  type LexicalEditor,
  type LexicalNode,
} from "lexical";

import type { AcceptedCanvasFrame } from "../frame.js";
import { readCanvasSelectionMapping } from "./selection-reader.js";
import {
  readTypingAttributesForPoint,
  resolveInputSelectionPoints,
  selectionAllowsGridRangeMutation,
} from "./selection-views.js";

/**
 * Ensure a non-empty headless document has a canonical RangeSelection.
 *
 * An empty root deliberately stays untouched: focus and pointer browsing are
 * view lifecycle, not document edits. The first actual edit materializes its
 * paragraph inside the same command transaction.
 */
export function ensureHeadlessRangeSelection(editor: LexicalEditor): boolean {
  const status = editor.read("latest", () => {
    const rootEmpty = $getRoot().isEmpty();
    if (rootEmpty) {
      return "empty" as const;
    }
    const selection = $getSelection();
    if ($isRangeSelection(selection)) {
      return "ready" as const;
    }
    if (selection !== null) {
      return "other-selection" as const;
    }
    return "initialize" as const;
  });
  if (status === "ready") {
    return true;
  }
  if (
    status === "empty" ||
    status === "other-selection" ||
    !editor.isEditable()
  ) {
    return false;
  }

  let ready = false;
  editor.update(
    () => {
      const root = $getRoot();
      const target = root.getLastChild();
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) {
        if ($isElementNode(target)) {
          target.selectEnd();
        } else {
          root.selectEnd();
        }
      }
      const initialized = $getSelection();
      if ($isRangeSelection(initialized)) {
        const attributes = readTypingAttributesForPoint(
          initialized.focus,
          "upstream",
        );
        if (attributes !== null) {
          initialized.setFormat(attributes.format);
          initialized.setStyle(attributes.style);
        }
        ready = true;
      }
    },
    { discrete: true },
  );
  return ready;
}

/**
 * Dispatch one plain-text insertion with any headless host preparation in the
 * same Lexical update. Temporary seeds never leak into JSON/history, and a
 * policy handler that consumes without applying the command gets the original
 * document and selection back.
 */
export function dispatchHeadlessControlledTextInsertion(
  editor: LexicalEditor,
  text: string,
  frame?: AcceptedCanvasFrame,
): boolean | null {
  if (text.length === 0) {
    return false;
  }
  return dispatchHeadlessCommand(
    editor,
    frame,
    CONTROLLED_TEXT_INSERTION_COMMAND,
    text,
    true,
    true,
  );
}

/** Dispatch a standard command against the exact accepted-frame selection. */
export function dispatchHeadlessCommandFromFrame<TPayload>(
  editor: LexicalEditor,
  frame: AcceptedCanvasFrame,
  command: LexicalCommand<TPayload>,
  payload: TPayload,
  initializeEmptyRoot = false,
): boolean | null {
  return dispatchHeadlessCommand(
    editor,
    frame,
    command,
    payload,
    false,
    initializeEmptyRoot,
  );
}

/** Give key policies first refusal, then stop before DOM-dependent deletion. */
export function dispatchHeadlessKeyDeletionCommandFromFrame(
  editor: LexicalEditor,
  frame: AcceptedCanvasFrame,
  command: LexicalCommand<KeyboardEvent>,
  payload: KeyboardEvent,
): boolean | null {
  return dispatchDeletionPolicies(
    editor,
    frame,
    command,
    payload,
    DELETE_CHARACTER_COMMAND,
  );
}

/** Run the standard deletion policies exactly once before Canvas continuation. */
export function dispatchHeadlessDeletionCommandFromFrame(
  editor: LexicalEditor,
  frame: AcceptedCanvasFrame,
  command: LexicalCommand<boolean>,
  backward: boolean,
): boolean | null {
  return dispatchDeletionPolicies(editor, frame, command, backward, command);
}

function dispatchDeletionPolicies<TPayload>(
  editor: LexicalEditor,
  frame: AcceptedCanvasFrame,
  command: LexicalCommand<TPayload>,
  payload: TPayload,
  deletionCommand: LexicalCommand<boolean>,
): boolean | null {
  let canvasFallbackRequested = false;
  const unregister = editor.registerCommand(
    deletionCommand,
    () => {
      canvasFallbackRequested = true;
      return true;
    },
    COMMAND_PRIORITY_BEFORE_EDITOR,
  );
  try {
    const handled = dispatchExactAcceptedFrameCommand(
      editor,
      frame,
      command,
      payload,
    );
    return handled === null ? null : canvasFallbackRequested ? false : handled;
  } finally {
    unregister();
  }
}

/**
 * Dispatch a key command to extension handlers while explicitly shielding
 * Canvas keyboard handling from Lexical's DOM-only editor fallback.
 * Structural/NodeSelection paths may opt into the RichText editor handler
 * because those branches operate entirely on Lexical nodes.
 */
export function dispatchHeadlessKeyCommandFromFrame(
  editor: LexicalEditor,
  frame: AcceptedCanvasFrame,
  command: LexicalCommand<KeyboardEvent>,
  payload: KeyboardEvent,
  allowRichTextEditorFallback: boolean,
  beforeEditorFallback?: () => boolean,
): boolean | null {
  if (allowRichTextEditorFallback && beforeEditorFallback === undefined) {
    return dispatchExactAcceptedFrameCommand(editor, frame, command, payload);
  }
  let canvasFallbackRequested = false;
  const unregister = editor.registerCommand(
    command,
    () => {
      // The immutable Surface fallback participates at the normal Lexical
      // priority boundary. Product editing commands get first refusal.
      if (beforeEditorFallback?.() === true) return true;
      if (allowRichTextEditorFallback) return false;
      canvasFallbackRequested = true;
      return true;
    },
    COMMAND_PRIORITY_BEFORE_EDITOR,
  );
  try {
    const handled = dispatchExactAcceptedFrameCommand(
      editor,
      frame,
      command,
      payload,
    );
    return handled === null ? null : canvasFallbackRequested ? false : handled;
  } finally {
    unregister();
  }
}

function dispatchExactAcceptedFrameCommand<TPayload>(
  editor: LexicalEditor,
  frame: AcceptedCanvasFrame,
  command: LexicalCommand<TPayload>,
  payload: TPayload,
): boolean | null {
  if (!editor.isEditable() || editor.getEditorState() !== frame.editorState) {
    return null;
  }
  const mapping = readCanvasSelectionMapping(
    frame.editorState,
    frame.formalLayout.blocks,
  );
  if (
    mapping.kind === "unmapped-standard" ||
    mapping.kind === "none" ||
    mapping.kind === "empty-root" ||
    (mapping.kind === "mapped-standard" &&
      !selectionAllowsGridRangeMutation(
        frame.editorState,
        frame.formalLayout.blocks,
        mapping.visual,
      ))
  ) {
    return null;
  }
  const handled = editor.dispatchCommand(command, payload);
  // Returning false does not make an observing command side-effect free.
  // Flush its pending selection/source changes before the caller checks the
  // AcceptedFrame authority for any default continuation.
  editor.read(() => undefined);
  return handled;
}

function dispatchHeadlessCommand<TPayload>(
  editor: LexicalEditor,
  frame: AcceptedCanvasFrame | undefined,
  command: LexicalCommand<TPayload>,
  payload: TPayload,
  convertNodeSelection: boolean,
  initializeEmptyRoot: boolean,
): boolean | null {
  if (!editor.isEditable()) {
    return null;
  }
  if (frame !== undefined && editor.getEditorState() !== frame.editorState) {
    return null;
  }
  const mapping =
    frame === undefined
      ? null
      : readCanvasSelectionMapping(
          frame.editorState,
          frame.formalLayout.blocks,
        );
  if (
    mapping?.kind === "unmapped-standard" ||
    mapping?.kind === "none" ||
    (mapping?.kind === "empty-root" && !initializeEmptyRoot)
  ) {
    return null;
  }
  const visualSelection =
    mapping?.kind === "mapped-standard" ? mapping.visual : null;
  if (
    frame !== undefined &&
    visualSelection !== null &&
    !selectionAllowsGridRangeMutation(
      frame.editorState,
      frame.formalLayout.blocks,
      visualSelection,
    )
  ) {
    return null;
  }
  let handled = false;
  let dispatched = false;
  const emptyRootSnapshot = initializeEmptyRoot
    ? readEmptyRootSnapshot(editor)
    : null;
  editor.update(
    () => {
      const emptyRootPreparation = prepareEmptyRootSelection(emptyRootSnapshot);
      const originalSelection = $getSelection();
      if (
        !$isRangeSelection(originalSelection) &&
        !$isNodeSelection(originalSelection)
      ) {
        if (originalSelection !== null) {
          dispatched = true;
          handled = editor.dispatchCommand(command, payload);
        }
        rollbackUntouchedEmptyRoot(emptyRootPreparation);
        return;
      }
      const selectionSnapshot = originalSelection.clone();
      let nodePreparation: NodeSelectionPreparation | null = null;
      let normalizedSignature: RangeSelectionSignature | null = null;

      if ($isRangeSelection(originalSelection)) {
        if (frame !== undefined && visualSelection !== null) {
          const resolved = resolveInputSelectionPoints(
            frame.formalLayout.blocks,
            visualSelection,
            originalSelection.anchor,
            originalSelection.focus,
          );
          if (resolved === null) {
            return;
          }
          if (
            !pointsEqual(originalSelection.anchor, resolved.anchor) ||
            !pointsEqual(originalSelection.focus, resolved.focus)
          ) {
            const normalized = originalSelection.clone();
            normalized.anchor.set(
              resolved.anchor.key,
              resolved.anchor.offset,
              resolved.anchor.type,
            );
            normalized.focus.set(
              resolved.focus.key,
              resolved.focus.offset,
              resolved.focus.type,
            );
            const attributes = readTypingAttributesForPoint(
              resolved.focus,
              "downstream",
            );
            if (attributes !== null) {
              normalized.setFormat(attributes.format);
              normalized.setStyle(attributes.style);
            }
            $setSelection(normalized);
            normalizedSignature = rangeSelectionSignature(normalized);
          }
        }
      } else if (convertNodeSelection) {
        nodePreparation = selectNodeSelectionAsRange(
          originalSelection.getNodes(),
        );
        if (nodePreparation === null) {
          return;
        }
      }

      dispatched = true;
      handled = editor.dispatchCommand(command, payload);
      if (
        normalizedSignature !== null &&
        (!handled || liveRangeSelectionMatches(normalizedSignature))
      ) {
        $setSelection(selectionSnapshot);
        return;
      }
      if (
        nodePreparation !== null &&
        nodeSelectionPreparationIsUntouched(nodePreparation)
      ) {
        $setSelection(selectionSnapshot);
      }
      rollbackUntouchedEmptyRoot(emptyRootPreparation);
    },
    { discrete: true },
  );
  return dispatched ? handled : null;
}

interface EmptyRootPreparation {
  readonly paragraphKey: string;
  readonly originalSelection: ReturnType<typeof $getSelection>;
}

interface EmptyRootSnapshot {
  readonly originalSelection: ReturnType<typeof $getSelection>;
}

function readEmptyRootSnapshot(
  editor: LexicalEditor,
): EmptyRootSnapshot | null {
  return editor.read("latest", () => {
    if (!$getRoot().isEmpty()) {
      return null;
    }
    const selection = $getSelection();
    if (
      selection !== null &&
      (!$isRangeSelection(selection) ||
        !selection.isCollapsed() ||
        selection.anchor.key !== "root" ||
        selection.anchor.offset !== 0 ||
        selection.anchor.type !== "element")
    ) {
      return null;
    }
    return {
      originalSelection: selection?.clone() ?? null,
    };
  });
}

function prepareEmptyRootSelection(
  snapshot: EmptyRootSnapshot | null,
): EmptyRootPreparation | null {
  if (snapshot === null) {
    return null;
  }
  const root = $getRoot();
  let paragraph = root.getFirstChild();
  if (root.isEmpty()) {
    paragraph = $createParagraphNode();
    root.append(paragraph);
  } else if (
    root.getChildrenSize() !== 1 ||
    !$isParagraphNode(paragraph) ||
    !paragraph.isEmpty()
  ) {
    return null;
  }
  const initializedSelection = $createRangeSelection();
  initializedSelection.anchor.set(paragraph.getKey(), 0, "element");
  initializedSelection.focus.set(paragraph.getKey(), 0, "element");
  $setSelection(initializedSelection);
  return {
    paragraphKey: paragraph.getKey(),
    originalSelection: snapshot.originalSelection,
  };
}

function rollbackUntouchedEmptyRoot(
  preparation: EmptyRootPreparation | null,
): void {
  if (preparation === null) {
    return;
  }
  const root = $getRoot();
  const paragraph = $getNodeByKey(preparation.paragraphKey);
  const selection = $getSelection();
  if (
    root.getChildrenSize() !== 1 ||
    root.getFirstChild()?.getKey() !== preparation.paragraphKey ||
    !$isElementNode(paragraph) ||
    !paragraph.isEmpty() ||
    !$isRangeSelection(selection) ||
    !selection.isCollapsed() ||
    selection.anchor.key !== preparation.paragraphKey ||
    selection.anchor.offset !== 0 ||
    selection.anchor.type !== "element"
  ) {
    return;
  }
  paragraph.remove();
  $setSelection(preparation.originalSelection);
}

interface NodeSelectionPreparation {
  readonly selectedKeys: readonly string[];
  readonly parentKey: string;
  readonly start: number;
  readonly end: number;
}

interface RangeSelectionSignature {
  readonly anchor: {
    readonly key: string;
    readonly offset: number;
    readonly type: string;
  };
  readonly focus: {
    readonly key: string;
    readonly offset: number;
    readonly type: string;
  };
  readonly format: number;
  readonly style: string;
}

function selectNodeSelectionAsRange(
  selectedNodes: readonly LexicalNode[],
): NodeSelectionPreparation | null {
  if (selectedNodes.length === 0) {
    return null;
  }
  const parent = selectedNodes[0]!.getParent();
  if (!$isElementNode(parent)) {
    return null;
  }
  const indices = selectedNodes
    .map((node) => {
      if (node.getParent()?.getKey() !== parent.getKey()) {
        return -1;
      }
      return node.getIndexWithinParent();
    })
    .sort((left, right) => left - right);
  if (
    indices[0] === -1 ||
    indices.some((index, position) => index !== indices[0]! + position)
  ) {
    return null;
  }
  const start = indices[0]!;
  const end = indices[indices.length - 1]! + 1;
  const selection = $createRangeSelection();
  selection.anchor.set(parent.getKey(), start, "element");
  selection.focus.set(parent.getKey(), end, "element");
  const attributes = readTypingAttributesForPoint(
    selection.focus,
    "downstream",
  );
  if (attributes !== null) {
    selection.setFormat(attributes.format);
    selection.setStyle(attributes.style);
  }
  $setSelection(selection);
  return {
    selectedKeys: selectedNodes.map((node) => node.getKey()),
    parentKey: parent.getKey(),
    start,
    end,
  };
}

function nodeSelectionPreparationIsUntouched(
  preparation: NodeSelectionPreparation,
): boolean {
  if (
    preparation.selectedKeys.some((key) => {
      const node = $getNodeByKey(key);
      return node === null || node.getParent() === null;
    })
  ) {
    return false;
  }
  const selection = $getSelection();
  return (
    $isRangeSelection(selection) &&
    selection.anchor.key === preparation.parentKey &&
    selection.anchor.offset === preparation.start &&
    selection.anchor.type === "element" &&
    selection.focus.key === preparation.parentKey &&
    selection.focus.offset === preparation.end &&
    selection.focus.type === "element"
  );
}

function pointsEqual(
  left: {
    readonly key: string;
    readonly offset: number;
    readonly type: string;
  },
  right: {
    readonly key: string;
    readonly offset: number;
    readonly type: string;
  },
): boolean {
  return (
    left.key === right.key &&
    left.offset === right.offset &&
    left.type === right.type
  );
}

function rangeSelectionSignature(
  selection: NonNullable<ReturnType<typeof $getSelection>> & {
    readonly anchor: {
      readonly key: string;
      readonly offset: number;
      readonly type: string;
    };
    readonly focus: {
      readonly key: string;
      readonly offset: number;
      readonly type: string;
    };
    readonly format: number;
    readonly style: string;
  },
): RangeSelectionSignature {
  return {
    anchor: {
      key: selection.anchor.key,
      offset: selection.anchor.offset,
      type: selection.anchor.type,
    },
    focus: {
      key: selection.focus.key,
      offset: selection.focus.offset,
      type: selection.focus.type,
    },
    format: selection.format,
    style: selection.style,
  };
}

function liveRangeSelectionMatches(
  signature: RangeSelectionSignature,
): boolean {
  const selection = $getSelection();
  return (
    $isRangeSelection(selection) &&
    pointsEqual(selection.anchor, signature.anchor) &&
    pointsEqual(selection.focus, signature.focus) &&
    selection.format === signature.format &&
    selection.style === signature.style
  );
}
