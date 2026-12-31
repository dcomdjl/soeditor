import {
  $getNodeByKey,
  $getSelection,
  $isNodeSelection,
  $isRangeSelection,
  INSERT_LINE_BREAK_COMMAND,
  INSERT_PARAGRAPH_COMMAND,
  KEY_ARROW_DOWN_COMMAND,
  KEY_ARROW_LEFT_COMMAND,
  KEY_ARROW_RIGHT_COMMAND,
  KEY_ARROW_UP_COMMAND,
  KEY_BACKSPACE_COMMAND,
  KEY_DELETE_COMMAND,
  KEY_ENTER_COMMAND,
  KEY_ESCAPE_COMMAND,
  KEY_TAB_COMMAND,
  KEY_DOWN_COMMAND,
  REDO_COMMAND,
  SELECT_ALL_COMMAND,
  UNDO_COMMAND,
  type LexicalCommand,
  type LexicalEditor,
} from "lexical";
import { $applyInlineCaretAction } from "@soeditor/core/surface";
import { $resolveCanvasInlineOwnerArrow } from "../selection/content-navigation.js";
import { getCanvasSurfaceRegistry } from "../../extension/canvas-surface-extension.js";
import {
  editableBlocksInBlocks,
  gridCellForBlockKey,
  gridCellForSourceKey,
  blockForKey,
  classifyInlineCaretKey,
  inlineOwnerArrowNavigationRequest,
} from "@soeditor/render-kernel";
import type {
  InlineOwnerNavigationRequest,
  CaretAffinity,
  CanvasBlockGridControlAxis,
  CanvasBlockGridControlsPayload,
} from "@soeditor/render-kernel";

import type { AcceptedCanvasFrame } from "../frame.js";
import { acquireCanvasDeletionContinuationFrame } from "./accepted-deletion.js";
import type { CanvasDeletionIntent } from "../selection/deletion-intent.js";
import {
  dispatchHeadlessKeyCommandFromFrame,
  dispatchHeadlessCommandFromFrame,
  dispatchHeadlessKeyDeletionCommandFromFrame,
  ensureHeadlessRangeSelection,
} from "../selection/headless-selection.js";
import {
  navigateVisualSelection,
  navigateVisualSelectionToLineBoundary,
  type CanvasArrowDirection,
  type CanvasDeleteDirection,
  type CanvasDeleteGranularity,
  type VisualNavigationResult,
} from "../selection/navigation.js";
import {
  setCollapsedSelectionFromBlockOffset,
  $setNodeSelectionFromKey,
  $setCollapsedSelectionAroundNode,
  setRangeSelectionFromBlockOffsets,
} from "../selection/selection-writer.js";
import { readSelectionOffsets } from "../selection/selection-reader.js";
import {
  readBlockGridControlsFocusView,
  visualSelectionHasPresentationCaret,
} from "../selection/selection-views.js";
import { releaseVisualSelectionHint } from "../selection/visual-selection-hint.js";
import {
  applyCanvasGridArrow,
  normalizeCanvasGridRangeSelection,
} from "../selection/grid-selection-extension.js";

type CanvasCaretAffinitySnapshot = Readonly<{
  readonly blockKey: string;
  readonly offset: number;
  readonly affinity: CaretAffinity;
}>;

interface CanvasKeyboardControllerDeps {
  readonly editor: LexicalEditor;
  readonly acquireFrame: () => AcceptedCanvasFrame | null;
  readonly canInteract: () => boolean;
  readonly isFrameCurrent: (frame: AcceptedCanvasFrame) => boolean;
  readonly isEditableFrame: (frame: AcceptedCanvasFrame) => boolean;
  readonly canEditFrameSelection: (frame: AcceptedCanvasFrame) => boolean;
  readonly canMutateFrameSelection: (frame: AcceptedCanvasFrame) => boolean;
  readonly dispatch: <TPayload>(
    command: LexicalCommand<TPayload>,
    payload: TPayload,
  ) => boolean;
  readonly continueCanvasDeletion: (
    frame: AcceptedCanvasFrame,
    direction: CanvasDeleteDirection,
    granularity: CanvasDeleteGranularity,
    updateTag?: string,
    precomputedIntent?: CanvasDeletionIntent | null,
  ) => boolean;
  readonly readCanvasDeletionIntent: (
    frame: AcceptedCanvasFrame,
    direction: CanvasDeleteDirection,
    granularity: CanvasDeleteGranularity,
  ) => CanvasDeletionIntent | null;
  readonly getCaretAffinity: () => CanvasCaretAffinitySnapshot | null;
  readonly publishCaretAffinity: (
    affinity: CanvasCaretAffinitySnapshot | null,
  ) => void;
  readonly beginKeyInteraction: () => void;
  readonly hasStructuralCompositionLease: () => boolean;
  readonly invalidateComposition: () => void;
  readonly hasActiveResizeGesture: () => boolean;
  readonly cancelResizeGesture: () => void;
  readonly onCaretActivity: () => void;
  /** Release native Surface input focus (Canvas equivalent of a DOM root blur). */
  readonly blurInput: () => void;
  readonly schedulePaint: () => void;
  readonly flushInputPresentation: () => void;
}

export interface CanvasKeyboardController {
  onKeyDown(event: KeyboardEvent): void;
  resetNavigation(): void;
}

/** Owns vertical-navigation continuity and all keyboard command routing. */
export function createCanvasKeyboardController(
  deps: CanvasKeyboardControllerDeps,
): CanvasKeyboardController {
  let verticalNavigationLease: {
    readonly editorState: AcceptedCanvasFrame["editorState"];
    readonly geometryRevision: number;
    readonly adapterRevision: number;
    readonly focus: {
      readonly blockKey: string;
      readonly offset: number;
    };
    readonly preferredX: number;
  } | null = null;

  const resetNavigation = (): void => {
    verticalNavigationLease = null;
  };

  const dispatchOwnerIntent = (
    nodeKey: string,
    action: InlineOwnerNavigationRequest["action"],
    origin: InlineOwnerNavigationRequest["origin"],
  ): boolean => {
    const node = $getNodeByKey(nodeKey);
    const command =
      node === null
        ? undefined
        : getCanvasSurfaceRegistry(deps.editor)?.getNodeAdapter(node.getType())
            ?.navigationCommand;
    return (
      command !== undefined &&
      deps.editor.dispatchCommand(command, {
        nodeKey,
        action,
        origin,
        surface: "canvas",
      })
    );
  };

  const dispatchKeyDeletion = (
    frame: AcceptedCanvasFrame,
    direction: CanvasDeleteDirection,
    command: LexicalCommand<KeyboardEvent>,
    event: KeyboardEvent,
  ): boolean => {
    const intent = deps.readCanvasDeletionIntent(frame, direction, "character");
    const keyHandled = dispatchHeadlessKeyDeletionCommandFromFrame(
      deps.editor,
      frame,
      command,
      event,
    );
    if (keyHandled !== false) return true;
    const current = acquireCanvasDeletionContinuationFrame(frame, deps);
    if (current === null) return true;
    return deps.continueCanvasDeletion(
      current,
      direction,
      "character",
      undefined,
      current === frame ? intent : undefined,
    );
  };

  const dispatchArrow = (
    frame: AcceptedCanvasFrame,
    direction: CanvasArrowDirection,
    command: LexicalCommand<KeyboardEvent>,
    event: KeyboardEvent,
  ): {
    readonly handled: boolean;
    readonly navigation?: VisualNavigationResult;
  } => {
    if (deps.editor.getRootElement() !== null) {
      return { handled: deps.dispatch(command, event) };
    }
    const nodeSelection = frame.editorState.read(() =>
      $isNodeSelection($getSelection()),
    );
    const visual = readSelectionOffsets(
      frame.editorState,
      frame.formalLayout.blocks,
    );
    const caretAffinity = deps.getCaretAffinity();
    const affinity =
      visual !== null &&
      caretAffinity?.blockKey === visual.focus.blockKey &&
      caretAffinity.offset === visual.focus.offset
        ? caretAffinity.affinity
        : "downstream";
    const target =
      visual === null
        ? null
        : navigateVisualSelection(
            frame.formalLayout,
            visual,
            direction,
            event.shiftKey,
            affinity,
          );
    let nativeNavigation: VisualNavigationResult | undefined;
    // Inline owner rules are shared with the DOM Surface (kernel reducer).
    // They run at the Surface fallback priority, after product commands.
    const applyOwnerNavigation = (): boolean => {
      if (
        event.shiftKey ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        (direction !== "left" && direction !== "right")
      )
        return false;
      const outcome = $resolveCanvasInlineOwnerArrow(
        frame.formalLayout,
        direction,
        visual,
        target,
      );
      if (outcome === null) return false;
      switch (outcome.kind) {
        case "blocked":
          return true;
        case "native":
          if (target !== null) nativeNavigation = target;
          return true;
        case "action": {
          if (
            !dispatchOwnerIntent(
              outcome.ownerKey,
              outcome.action,
              outcome.origin,
            )
          )
            $applyInlineCaretAction(
              { ownerKey: outcome.ownerKey, boundaryKey: outcome.ownerKey },
              outcome.action,
            );
          deps.publishCaretAffinity(null);
          return true;
        }
        case "select-owner":
        case "exit-owner": {
          const request = inlineOwnerArrowNavigationRequest(outcome);
          if (
            dispatchOwnerIntent(
              outcome.ownerKey,
              request.action,
              request.origin,
            )
          )
            return true;
          const applied =
            outcome.kind === "select-owner"
              ? $setNodeSelectionFromKey(outcome.ownerKey)
              : $setCollapsedSelectionAroundNode(
                  outcome.ownerKey,
                  outcome.edge,
                );
          if (applied) deps.publishCaretAffinity(null);
          return applied;
        }
      }
    };
    const targetBlock =
      target === null
        ? undefined
        : blockForKey(frame.formalLayout, target.focus.blockKey);
    const targetOffset = target?.focus.offset;
    const targetsAtomic =
      targetOffset !== undefined &&
      targetBlock?.atomRuns?.some(
        (atom) => targetOffset >= atom.start && targetOffset <= atom.end,
      ) === true;
    const handled =
      dispatchHeadlessKeyCommandFromFrame(
        deps.editor,
        frame,
        command,
        event,
        nodeSelection || targetsAtomic,
        applyOwnerNavigation,
      ) ?? false;
    return nativeNavigation === undefined
      ? { handled }
      : { handled: false, navigation: nativeNavigation };
  };

  /**
   * DOM parity: Lexical's editor KEY_DOWN handler routes Escape into
   * KEY_ESCAPE_COMMAND, where product handlers get first refusal and the
   * RichText default blurs a RangeSelection editor. Canvas dispatches the same
   * command and lets that default run; its `editor.blur()` only knows a Lexical
   * DOM root, so when the default handler consumes Escape, Canvas releases its
   * own native input focus. Like DOM, Escape is never preventDefault'ed here.
   */
  const dispatchEscape = (
    frame: AcceptedCanvasFrame,
    event: KeyboardEvent,
  ): void => {
    let reachedEditorDefault = false;
    const handled = dispatchHeadlessKeyCommandFromFrame(
      deps.editor,
      frame,
      KEY_ESCAPE_COMMAND,
      event,
      true,
      () => {
        reachedEditorDefault = true;
        return false;
      },
    );
    if (handled === true && reachedEditorDefault) {
      deps.blurInput();
    }
  };

  const navigationTarget = (
    frame: AcceptedCanvasFrame,
    selection: NonNullable<ReturnType<typeof readSelectionOffsets>>,
    direction: CanvasArrowDirection,
    extend: boolean,
  ): VisualNavigationResult | null => {
    const layout = frame.formalLayout;
    const caretAffinity = deps.getCaretAffinity();
    const affinity =
      caretAffinity?.blockKey === selection.focus.blockKey &&
      caretAffinity.offset === selection.focus.offset
        ? caretAffinity.affinity
        : "downstream";
    return navigateVisualSelection(
      layout,
      selection,
      direction,
      extend,
      affinity,
      direction === "up" || direction === "down"
        ? verticalNavigationLease?.editorState === frame.editorState &&
          verticalNavigationLease.geometryRevision === frame.geometryRevision &&
          verticalNavigationLease.adapterRevision === frame.adapterRevision &&
          verticalNavigationLease.focus.blockKey === selection.focus.blockKey &&
          verticalNavigationLease.focus.offset === selection.focus.offset
          ? verticalNavigationLease.preferredX
          : null
        : null,
    );
  };

  const applyKeyboardNavigation = (
    frame: AcceptedCanvasFrame,
    direction: CanvasArrowDirection,
    extend: boolean,
    provenTarget?: VisualNavigationResult,
  ): boolean => {
    const layout = frame.formalLayout;
    const selection = readSelectionOffsets(frame.editorState, layout.blocks);
    if (selection === null) {
      return false;
    }
    const result =
      provenTarget ?? navigationTarget(frame, selection, direction, extend);
    if (result === null || !deps.isFrameCurrent(frame)) {
      return false;
    }
    if (
      extend &&
      (selection.anchor.presentationCaret !== undefined ||
        selection.focus.presentationCaret !== undefined ||
        result.anchor.presentationCaret !== undefined ||
        result.focus.presentationCaret !== undefined)
    ) {
      // Presentation text is caret-addressable but not document-selectable.
      // Consume Shift+Arrow without manufacturing a Lexical range over
      // config-derived glyphs that do not exist in EditorState.
      return true;
    }
    const anchorBlock = blockForKey(layout, result.anchor.blockKey);
    const focusBlock = blockForKey(layout, result.focus.blockKey);
    if (anchorBlock === undefined || focusBlock === undefined) {
      return false;
    }
    const contentEdge = result.focusInlineCaret;
    if (
      !extend &&
      (contentEdge?.action === "content-first" ||
        contentEdge?.action === "content-last") &&
      focusBlock.inlineContentCaretRuns?.some(
        (run) => run.key === contentEdge.ownerKey,
      ) !== true
    ) {
      // A shell edge that means content-first/last without a projected
      // content caret run resolves through the live Lexical topology, as the
      // DOM Surface does; a non-element owner keeps the caret in place.
      const action = contentEdge.action;
      deps.editor.update(
        () => {
          $applyInlineCaretAction(
            {
              ownerKey: contentEdge.ownerKey,
              boundaryKey: contentEdge.boundaryKey,
            },
            action,
          );
        },
        { discrete: true },
      );
      verticalNavigationLease = null;
      deps.publishCaretAffinity(null);
      return true;
    }
    setRangeSelectionFromBlockOffsets(
      deps.editor,
      anchorBlock,
      result.anchor.offset,
      focusBlock,
      result.focus.offset,
      extend ? "upstream" : result.focusAffinity,
      result.focusAffinity,
      undefined,
      undefined,
      undefined,
      result.anchorInlineCaret,
      result.focusInlineCaret,
      undefined,
      undefined,
      result.anchor.formattingContext,
      result.focus.formattingContext,
    );
    verticalNavigationLease =
      result.preferredX === null
        ? null
        : {
            editorState: deps.editor.getEditorState(),
            geometryRevision: frame.geometryRevision,
            adapterRevision: frame.adapterRevision,
            focus: result.focus,
            preferredX: result.preferredX,
          };
    deps.publishCaretAffinity({
      blockKey: result.focus.blockKey,
      offset: result.focus.offset,
      affinity: result.focusAffinity,
    });
    return true;
  };

  const moveGridCellCaret = (
    frame: AcceptedCanvasFrame,
    backwards: boolean,
  ): boolean => {
    if (!deps.isFrameCurrent(frame)) {
      return false;
    }
    const selection = readSelectionOffsets(
      frame.editorState,
      frame.formalLayout.blocks,
    );
    if (selection === null || !selection.collapsed) {
      return false;
    }
    const address = gridCellForBlockKey(
      frame.formalLayout,
      selection.focus.blockKey,
    );
    if (address === null) {
      return false;
    }
    const currentIndex = address.grid.cells.findIndex(
      (cell) => cell.source.key === address.cell.source.key,
    );
    const target = address.grid.cells[currentIndex + (backwards ? -1 : 1)];
    if (currentIndex < 0 || target === undefined) {
      return false;
    }
    const targetBlocks = editableBlocksInBlocks(target.blocks);
    const block = backwards ? targetBlocks.at(-1) : targetBlocks[0];
    if (block === undefined) {
      return false;
    }
    const offset = backwards ? block.text.length : 0;
    const affinity: CaretAffinity = backwards ? "upstream" : "downstream";
    setCollapsedSelectionFromBlockOffset(deps.editor, block, offset, affinity);
    deps.publishCaretAffinity({ blockKey: block.key, offset, affinity });
    return true;
  };

  const collapseGridSelection = (frame: AcceptedCanvasFrame): boolean => {
    if (!deps.isFrameCurrent(frame)) {
      return false;
    }
    const focusCellKey = frame.editorState.read(() => {
      const selection = $getSelection();
      if (
        selection === null ||
        $isRangeSelection(selection) ||
        $isNodeSelection(selection)
      ) {
        return null;
      }
      return selection.getStartEndPoints()?.[1].key ?? null;
    });
    if (focusCellKey === null) {
      return false;
    }
    const address = gridCellForSourceKey(frame.formalLayout, focusCellKey);
    if (address === null) {
      return false;
    }
    const block = editableBlocksInBlocks(address.cell.blocks).at(-1);
    if (block === undefined) {
      return false;
    }
    const offset = block.text.length;
    setCollapsedSelectionFromBlockOffset(
      deps.editor,
      block,
      offset,
      "upstream",
    );
    deps.publishCaretAffinity({
      blockKey: block.key,
      offset,
      affinity: "upstream",
    });
    return true;
  };

  const isGridControlsFrameEditable = (
    frame: AcceptedCanvasFrame,
    gridKey: string,
    command: LexicalCommand<CanvasBlockGridControlsPayload>,
  ): boolean => {
    if (!deps.isEditableFrame(frame)) {
      return false;
    }
    const block = blockForKey(frame.formalLayout, gridKey);
    if (block?.grid?.controls?.command !== command) {
      return false;
    }
    const readonlyKeys = new Set(frame.formalLayout.readonlyNodeKeys ?? []);
    return (
      !readonlyKeys.has(gridKey) &&
      !(block.containerPath ?? []).some((item) => readonlyKeys.has(item.key))
    );
  };

  const dispatchGridControlsKeyboardMove = (
    frame: AcceptedCanvasFrame,
    event: KeyboardEvent,
  ): boolean => {
    if (!event.altKey) {
      return false;
    }
    const axis: CanvasBlockGridControlAxis | null =
      event.key === "ArrowLeft" || event.key === "ArrowRight"
        ? "column"
        : event.key === "ArrowUp" || event.key === "ArrowDown"
          ? "row"
          : null;
    if (axis === null) {
      return false;
    }
    const focus = readBlockGridControlsFocusView(
      frame.editorState,
      frame.formalLayout.blocks,
    );
    if (focus === null) {
      return false;
    }
    const block = blockForKey(frame.formalLayout, focus.gridKey);
    const config = block?.grid?.controls;
    if (block?.grid === undefined || config === undefined) {
      return false;
    }
    event.preventDefault();
    if (
      !config.reorder ||
      focus.rowSpan !== 1 ||
      focus.columnSpan !== 1 ||
      !isGridControlsFrameEditable(frame, focus.gridKey, config.command)
    ) {
      return true;
    }
    const fromIndex = axis === "column" ? focus.column : focus.row;
    const itemCount =
      axis === "column"
        ? block.grid.columnOffsets.length - 1
        : block.grid.rowOffsets.length - 1;
    const delta = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
    const toIndex = Math.max(0, Math.min(itemCount - 1, fromIndex + delta));
    if (toIndex === fromIndex) {
      return true;
    }
    const handled = deps.dispatch(
      config.command,
      Object.freeze({
        kind: "move" as const,
        gridKey: focus.gridKey,
        axis,
        sourceCellKey: focus.cellKey,
        fromIndex,
        toIndex,
      }),
    );
    if (handled) {
      deps.flushInputPresentation();
    }
    return true;
  };

  return {
    resetNavigation,
    onKeyDown(event: KeyboardEvent): void {
      deps.beginKeyInteraction();
      if (!deps.canInteract() || event.isComposing) {
        return;
      }
      if (event.key === "Escape" && deps.hasActiveResizeGesture()) {
        event.preventDefault();
        deps.cancelResizeGesture();
        return;
      }
      if (deps.hasStructuralCompositionLease()) {
        deps.invalidateComposition();
      }
      if (deps.editor.isEditable()) {
        ensureHeadlessRangeSelection(deps.editor);
      }
      let frame = deps.acquireFrame();
      if (frame === null) {
        return;
      }
      const observedKey = dispatchHeadlessKeyCommandFromFrame(
        deps.editor,
        frame,
        KEY_DOWN_COMMAND,
        event,
        false,
      );
      if (observedKey === true) {
        event.preventDefault();
        deps.onCaretActivity();
        deps.flushInputPresentation();
        return;
      }
      if (!deps.isFrameCurrent(frame)) {
        frame = deps.acquireFrame();
        if (frame === null) return;
      }
      const presentationVisual = readSelectionOffsets(
        frame.editorState,
        frame.formalLayout.blocks,
      );
      if (
        presentationVisual !== null &&
        visualSelectionHasPresentationCaret(presentationVisual)
      ) {
        switch (
          classifyInlineCaretKey(
            {
              key: event.key,
              shiftKey: event.shiftKey,
              altKey: event.altKey,
              ctrlKey: event.ctrlKey,
              metaKey: event.metaKey,
              altGraph: event.getModifierState("AltGraph"),
            },
            { presentation: true },
          )
        ) {
          case "walk-presentation":
            // A valid presentation caret owns horizontal routing even if the
            // layout cannot prove a next stop: the hidden canonical owner
            // boundary must not leak to host/default keyboard behavior.
            event.preventDefault();
            applyKeyboardNavigation(
              frame,
              event.key === "ArrowLeft" ? "left" : "right",
              false,
            );
            deps.onCaretActivity();
            deps.flushInputPresentation();
            return;
          case "consume":
            // Read-only presentation text: no range, movement or mutation.
            event.preventDefault();
            return;
          case "release-and-pass":
            // Continue from the canonical owner boundary (DOM clears its lease).
            releaseVisualSelectionHint(frame.editorState);
            deps.schedulePaint();
            break;
          default:
            break;
        }
      }
      if (dispatchGridControlsKeyboardMove(frame, event)) {
        resetNavigation();
        return;
      }
      if (
        event.key === "Escape" &&
        deps.isEditableFrame(frame) &&
        collapseGridSelection(frame)
      ) {
        event.preventDefault();
        resetNavigation();
        deps.flushInputPresentation();
        return;
      }
      if (event.key === "Escape") {
        resetNavigation();
        dispatchEscape(frame, event);
        return;
      }
      const editable = deps.canEditFrameSelection(frame);
      const mutationScoped = deps.canMutateFrameSelection(frame);
      if ((event.key === "Home" || event.key === "End") && !event.altKey) {
        const visual = readSelectionOffsets(
          frame.editorState,
          frame.formalLayout.blocks,
        );
        event.preventDefault();
        if (visual === null) return;
        const affinity = deps.getCaretAffinity();
        const result = navigateVisualSelectionToLineBoundary(
          frame.formalLayout,
          visual,
          event.key === "Home" ? "start" : "end",
          event.shiftKey,
          affinity?.blockKey === visual.focus.blockKey &&
            affinity.offset === visual.focus.offset
            ? affinity.affinity
            : "downstream",
          event.ctrlKey || event.metaKey ? "document" : "line",
        );
        if (
          result !== null &&
          applyKeyboardNavigation(
            frame,
            event.key === "Home" ? "left" : "right",
            event.shiftKey,
            result,
          )
        ) {
          deps.onCaretActivity();
          deps.flushInputPresentation();
        }
        return;
      }
      const shortcutKey = event.key.toLowerCase();
      if (
        editable &&
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        (shortcutKey === "z" || shortcutKey === "y")
      ) {
        const redo = shortcutKey === "y" || event.shiftKey;
        const handled = deps.dispatch(
          redo ? REDO_COMMAND : UNDO_COMMAND,
          undefined,
        );
        if (handled) {
          event.preventDefault();
          deps.onCaretActivity();
          deps.publishCaretAffinity(null);
          resetNavigation();
          deps.flushInputPresentation();
        }
        return;
      }
      const arrowDirection: CanvasArrowDirection | null =
        event.key === "ArrowLeft"
          ? "left"
          : event.key === "ArrowRight"
            ? "right"
            : event.key === "ArrowUp"
              ? "up"
              : event.key === "ArrowDown"
                ? "down"
                : null;
      if (arrowDirection !== null) {
        const arrowDispatch =
          arrowDirection === "left"
            ? dispatchArrow(
                frame,
                arrowDirection,
                KEY_ARROW_LEFT_COMMAND,
                event,
              )
            : arrowDirection === "right"
              ? dispatchArrow(
                  frame,
                  arrowDirection,
                  KEY_ARROW_RIGHT_COMMAND,
                  event,
                )
              : arrowDirection === "up"
                ? dispatchArrow(
                    frame,
                    arrowDirection,
                    KEY_ARROW_UP_COMMAND,
                    event,
                  )
                : dispatchArrow(
                    frame,
                    arrowDirection,
                    KEY_ARROW_DOWN_COMMAND,
                    event,
                  );
        const commandHandled = arrowDispatch.handled;
        const gridFrame = frame;
        // Table selection rules (DOM: official Lexical TableObserver) run
        // after product commands and before plain visual navigation.
        const gridHandled =
          !commandHandled &&
          arrowDispatch.navigation === undefined &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          applyCanvasGridArrow({
            editor: deps.editor,
            layout: gridFrame.formalLayout,
            direction: arrowDirection,
            shiftKey: event.shiftKey,
            dispatch: deps.dispatch,
            navigate: () => {
              const visual = readSelectionOffsets(
                gridFrame.editorState,
                gridFrame.formalLayout.blocks,
              );
              return visual === null
                ? null
                : navigationTarget(gridFrame, visual, arrowDirection, true);
            },
          });
        const navigationHandled =
          commandHandled || gridHandled
            ? false
            : applyKeyboardNavigation(
                frame,
                arrowDirection,
                event.shiftKey,
                arrowDispatch.navigation,
              );
        if (navigationHandled && event.shiftKey) {
          normalizeCanvasGridRangeSelection(
            deps.editor,
            frame.formalLayout,
            deps.dispatch,
          );
        }
        const handled = commandHandled || gridHandled || navigationHandled;
        if (handled) {
          if (commandHandled || gridHandled) {
            deps.publishCaretAffinity(null);
            resetNavigation();
          }
          event.preventDefault();
          deps.onCaretActivity();
          deps.flushInputPresentation();
        }
        return;
      }
      resetNavigation();
      let handled = false;
      switch (event.key) {
        case "Enter": {
          if (!editable) {
            break;
          }
          handled = true;
          if (!mutationScoped) {
            break;
          }
          const keyHandled = dispatchHeadlessCommandFromFrame(
            deps.editor,
            frame,
            KEY_ENTER_COMMAND,
            event,
            true,
          );
          if (keyHandled !== false) {
            break;
          }
          // A native editor may defer Enter to beforeinput, but a textarea
          // transport cannot decide paragraph versus soft-line-break semantics.
          // Never reuse its old mutation point after an observing key handler
          // has changed source, geometry, editability, or Surface authority.
          if (
            deps.canInteract() &&
            deps.isFrameCurrent(frame) &&
            deps.canMutateFrameSelection(frame)
          ) {
            if (event.shiftKey) {
              dispatchHeadlessCommandFromFrame(
                deps.editor,
                frame,
                INSERT_LINE_BREAK_COMMAND,
                false,
                true,
              );
            } else {
              dispatchHeadlessCommandFromFrame(
                deps.editor,
                frame,
                INSERT_PARAGRAPH_COMMAND,
                undefined,
                true,
              );
            }
          }
          break;
        }
        case "Backspace":
          handled =
            editable &&
            (!mutationScoped ||
              dispatchKeyDeletion(
                frame,
                "backward",
                KEY_BACKSPACE_COMMAND,
                event,
              ));
          break;
        case "Delete":
          handled =
            editable &&
            (!mutationScoped ||
              dispatchKeyDeletion(frame, "forward", KEY_DELETE_COMMAND, event));
          break;
        case "Tab":
          handled =
            editable &&
            (!mutationScoped ||
              (dispatchHeadlessCommandFromFrame(
                deps.editor,
                frame,
                KEY_TAB_COMMAND,
                event,
                true,
              ) ??
                false));
          if (!handled && editable) {
            handled = moveGridCellCaret(frame, event.shiftKey);
          }
          break;
        case "a":
        case "A":
          if (event.metaKey || event.ctrlKey) {
            handled = deps.dispatch(SELECT_ALL_COMMAND, event);
          }
          break;
      }
      if (handled) {
        event.preventDefault();
        deps.onCaretActivity();
        deps.flushInputPresentation();
      }
    },
  };
}
