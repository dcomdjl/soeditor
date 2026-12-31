import {
  $getClipboardDataFromSelection,
  setLexicalClipboardDataTransfer,
} from "@lexical/clipboard";
import {
  $getSelection,
  $isEventFromEmbeddedInput,
  COMMAND_PRIORITY_BEFORE_CRITICAL,
  COMMAND_PRIORITY_BEFORE_EDITOR,
  COPY_COMMAND,
  CUT_COMMAND,
  CUT_TAG,
  INSERT_LINE_BREAK_COMMAND,
  INSERT_PARAGRAPH_COMMAND,
  PASTE_COMMAND,
  REDO_COMMAND,
  UNDO_COMMAND,
  mergeRegister,
  type LexicalCommand,
  type LexicalEditor,
} from "lexical";

import {
  canFallbackStructuralComposition,
  commitCompositionToLexical,
  isCompositionBookmarkCurrent,
  readCompositionBookmark,
  readStructuralCompositionBookmark,
  type CompositionRangeLease,
  type CompositionSession,
} from "./ime-composition.js";
import type { AcceptedCanvasFrame } from "../frame.js";
import type { CaretAffinity } from "@soeditor/render-kernel";
import {
  dispatchHeadlessCommandFromFrame,
  dispatchHeadlessControlledTextInsertion,
  ensureHeadlessRangeSelection,
} from "../selection/headless-selection.js";
import type {
  CanvasDeleteDirection,
  CanvasDeleteGranularity,
} from "../selection/navigation.js";
import type { SurfaceCompositionActivity } from "@soeditor/core/surface";
import type {
  CanvasNativeCompositionEvent,
  CanvasNativeTextEditEvent,
} from "./native-text-input.js";
import type { CanvasImeDebugLog } from "./ime-debug.js";

function hasClipboardPayload(transfer: DataTransfer | null): boolean {
  return (
    transfer !== null &&
    (transfer.getData("text/plain").length > 0 ||
      transfer.getData("text/html").length > 0)
  );
}

interface PendingInputReceipt {
  readonly source: "beforeinput" | "composition";
  readonly inputType: string;
  readonly data: string | null;
}

interface CanvasTextInputControllerDeps {
  readonly imeDebug: CanvasImeDebugLog | null;
  readonly editor: LexicalEditor;
  readonly resetTransientText: () => void;
  readonly composition: CompositionSession;
  readonly acquireFrame: () => AcceptedCanvasFrame | null;
  readonly canInteract: () => boolean;
  readonly canEditFrameSelection: (frame: AcceptedCanvasFrame) => boolean;
  readonly canComposeFrame: (frame: AcceptedCanvasFrame) => boolean;
  readonly canMutateFrameSelection: (frame: AcceptedCanvasFrame) => boolean;
  readonly isWholeOwnerSelection: (frame: AcceptedCanvasFrame) => boolean;
  readonly isFrameCurrent: (frame: AcceptedCanvasFrame) => boolean;
  readonly dispatch: <TPayload>(
    command: LexicalCommand<TPayload>,
    payload: TPayload,
  ) => boolean;
  readonly dispatchCanvasDeletion: (
    frame: AcceptedCanvasFrame,
    direction: CanvasDeleteDirection,
    granularity: CanvasDeleteGranularity,
    updateTag?: string,
  ) => boolean;
  readonly continueCanvasDeletion: CanvasTextInputControllerDeps["dispatchCanvasDeletion"];
  readonly publishCaretAffinity: (
    affinity: {
      readonly blockKey: string;
      readonly offset: number;
      readonly affinity: CaretAffinity;
    } | null,
  ) => void;
  readonly resetKeyboardNavigation: () => void;
  readonly onCompositionActivityChange: (
    activity: SurfaceCompositionActivity | null,
  ) => void;
  readonly onCaretActivity: () => void;
  readonly schedulePaint: () => void;
  /** Publish the current input geometry before the native event returns. */
  readonly flushInputPresentation: () => void;
}

export interface CanvasTextInputController {
  bindClipboardCommands(ownerWindow: Window & typeof globalThis): () => void;
  clearInputReceipt(): void;
  hasActiveCompositionLease(): boolean;
  hasStructuralCompositionLease(): boolean;
  invalidateComposition(data?: string | null): void;
  cleanupAfterFailure(): readonly unknown[];
  onCompositionStart(): void;
  onCompositionUpdate(event: CanvasNativeCompositionEvent): void;
  onCompositionEnd(event: CanvasNativeCompositionEvent): void;
  onImeInput(event: CanvasNativeTextEditEvent): void;
  onBeforeInput(event: CanvasNativeTextEditEvent): void;
  onCopy(event: ClipboardEvent): void;
  onCut(event: ClipboardEvent): void;
  onPaste(event: ClipboardEvent): void;
}

/** Owns the hidden-textarea protocol and its composition/input receipts. */
export function createCanvasTextInputController(
  deps: CanvasTextInputControllerDeps,
): CanvasTextInputController {
  let pendingInputReceipt: PendingInputReceipt | null = null;
  let suppressedInputTail: PendingInputReceipt | null = null;
  let structuralCompositionLease: CompositionRangeLease | null = null;
  const imeDebug = deps.imeDebug;

  const compositionDebugSnapshot = (): Readonly<Record<string, unknown>> => {
    const snapshot = deps.composition.getSnapshot();
    return Object.freeze({
      status: snapshot.status,
      sessionId: snapshot.sessionId,
      revision: snapshot.revision,
      preeditLength:
        snapshot.status === "composing" ? snapshot.preedit.length : null,
      blockKey:
        snapshot.status === "composing" ? snapshot.bookmark.blockKey : null,
      startOffset:
        snapshot.status === "composing" ? snapshot.bookmark.startOffset : null,
      endOffset:
        snapshot.status === "composing" ? snapshot.bookmark.endOffset : null,
    });
  };

  const flushInputPresentation = (): void => {
    imeDebug?.("controller.input-presentation-flush", {
      phase: "begin",
      composition: compositionDebugSnapshot(),
    });
    deps.flushInputPresentation();
    imeDebug?.("controller.input-presentation-flush", {
      phase: "end",
      composition: compositionDebugSnapshot(),
    });
  };

  const inputReceiptSnapshot = (
    receipt: PendingInputReceipt | null,
  ): Readonly<Record<string, unknown>> | null =>
    receipt === null
      ? null
      : Object.freeze({
          source: receipt.source,
          inputType: receipt.inputType,
          dataLength: receipt.data?.length ?? null,
        });

  const matchesInputReceipt = (
    event: CanvasNativeTextEditEvent,
    receipt: PendingInputReceipt,
  ): boolean => {
    const data = event.text;
    if (receipt.source === "composition") {
      return (
        event.inputType.includes("Composition") ||
        ((event.inputType === "insertText" ||
          event.inputType === "insertReplacementText") &&
          receipt.data !== null &&
          data === receipt.data)
      );
    }
    return (
      event.inputType === receipt.inputType &&
      (receipt.data === null || data === receipt.data)
    );
  };

  const clearInputReceipt = (): void => {
    pendingInputReceipt = null;
    suppressedInputTail = null;
  };

  const setPendingInputReceipt = (receipt: PendingInputReceipt): void => {
    pendingInputReceipt = receipt;
    suppressedInputTail = null;
  };

  const invalidateComposition = (data: string | null = null): void => {
    imeDebug?.("controller.composition-invalidated", {
      composition: compositionDebugSnapshot(),
      structuralLease: structuralCompositionLease !== null,
      finalDataLength: data?.length ?? null,
      pendingReceipt: inputReceiptSnapshot(pendingInputReceipt),
      suppressedTail: inputReceiptSnapshot(suppressedInputTail),
    });
    deps.composition.cancel();
    structuralCompositionLease = null;
    deps.resetTransientText();
    setPendingInputReceipt({
      source: "composition",
      inputType: "insertCompositionText",
      data,
    });
    // Observers may synchronously begin another composition. Finish every
    // write owned by the cancelled session before publishing its idle state.
    deps.onCompositionActivityChange(null);
    imeDebug?.("controller.composition-invalidated-state", {
      composition: compositionDebugSnapshot(),
      pendingReceipt: inputReceiptSnapshot(pendingInputReceipt),
    });
  };

  const dispatchCanvasCut = (
    frame: AcceptedCanvasFrame,
    event: ClipboardEvent,
  ): boolean => {
    let canvasFallbackRequested = false;
    const unregister = deps.editor.registerCommand(
      CUT_COMMAND,
      () => {
        canvasFallbackRequested = true;
        return true;
      },
      COMMAND_PRIORITY_BEFORE_EDITOR,
    );
    let handled = false;
    try {
      handled = deps.dispatch(CUT_COMMAND, event);
    } finally {
      unregister();
    }
    if (!canvasFallbackRequested) {
      return handled;
    }
    if (
      !deps.isFrameCurrent(frame) ||
      !deps.dispatch(COPY_COMMAND, event) ||
      !hasClipboardPayload(event.clipboardData)
    ) {
      return true;
    }
    // Canvas owns a real ClipboardEvent: serialize first, then remove the exact
    // accepted selection synchronously so disposal cannot strand a mutation.
    deps.continueCanvasDeletion(frame, "backward", "character", CUT_TAG);
    return true;
  };

  return {
    bindClipboardCommands(ownerWindow: Window & typeof globalThis): () => void {
      const canWriteClipboard = (): boolean =>
        typeof ownerWindow.DataTransfer === "function" &&
        typeof ownerWindow.ClipboardEvent === "function" &&
        (typeof ownerWindow.navigator?.clipboard?.write === "function" ||
          typeof ownerWindow.navigator?.clipboard?.writeText === "function");

      const createSyntheticEvent = (
        type: "copy" | "cut",
      ): {
        readonly event: ClipboardEvent;
        readonly transfer: DataTransfer;
      } => {
        const transfer = new ownerWindow.DataTransfer();
        const event = new ownerWindow.ClipboardEvent(type, {
          bubbles: true,
          cancelable: true,
          clipboardData: transfer,
        });
        // Firefox may ignore clipboardData in synthetic event init.
        if (event.clipboardData !== transfer) {
          Object.defineProperty(event, "clipboardData", { value: transfer });
        }
        return { event, transfer };
      };

      const writeTransferToSystemClipboard = (transfer: DataTransfer): void => {
        const plain = transfer.getData("text/plain");
        const html = transfer.getData("text/html");
        if (plain.length === 0 && html.length === 0) {
          return;
        }
        const clipboard = ownerWindow.navigator?.clipboard;
        if (
          typeof clipboard?.write === "function" &&
          typeof ownerWindow.ClipboardItem === "function" &&
          typeof ownerWindow.Blob === "function"
        ) {
          const items: Record<string, Blob> = {
            "text/plain": new ownerWindow.Blob([plain], {
              type: "text/plain",
            }),
            ...(html.length === 0
              ? {}
              : {
                  "text/html": new ownerWindow.Blob([html], {
                    type: "text/html",
                  }),
                }),
          };
          void clipboard
            .write([new ownerWindow.ClipboardItem(items)])
            .catch(() => {
              if (typeof clipboard.writeText === "function") {
                void clipboard.writeText(plain).catch(() => undefined);
              }
            });
          return;
        }
        if (typeof clipboard?.writeText === "function") {
          void clipboard.writeText(plain).catch(() => undefined);
        }
      };

      const runProgrammaticCanvasCut = (
        frame: AcceptedCanvasFrame,
        event: ClipboardEvent,
        transfer: DataTransfer,
      ): void => {
        let canvasFallbackRequested = false;
        const unregister = deps.editor.registerCommand(
          CUT_COMMAND,
          () => {
            canvasFallbackRequested = true;
            return true;
          },
          COMMAND_PRIORITY_BEFORE_EDITOR,
        );
        let handled = false;
        try {
          handled = deps.editor.dispatchCommand(CUT_COMMAND, event);
        } finally {
          unregister();
        }
        if (!canvasFallbackRequested) {
          if (handled) {
            deps.editor.update(() => {
              writeTransferToSystemClipboard(transfer);
            });
          }
          return;
        }
        if (
          !deps.isFrameCurrent(frame) ||
          !deps.editor.dispatchCommand(COPY_COMMAND, event) ||
          !hasClipboardPayload(transfer)
        ) {
          return;
        }
        deps.editor.update(() => {
          writeTransferToSystemClipboard(transfer);
        });
        deps.continueCanvasDeletion(frame, "backward", "character", CUT_TAG);
      };

      return mergeRegister(
        // The rich-text default consults the browser DOM selection, which
        // belongs to the transport element, not a Lexical root on Canvas.
        // Keep product-specific copy commands ahead of this default.
        deps.editor.registerCommand(
          COPY_COMMAND,
          (event) => {
            if (
              event === null ||
              !("clipboardData" in event) ||
              $isEventFromEmbeddedInput(event)
            )
              return false;
            const selection = $getSelection();
            if (
              selection === null ||
              selection.isCollapsed() ||
              event.clipboardData === null
            )
              return true;
            event.preventDefault();
            setLexicalClipboardDataTransfer(
              event.clipboardData,
              $getClipboardDataFromSelection(selection),
            );
            return true;
          },
          COMMAND_PRIORITY_BEFORE_EDITOR,
        ),
        deps.editor.registerCommand(
          COPY_COMMAND,
          (event) => {
            if (event !== null) {
              return false;
            }
            if (!deps.canInteract() || !canWriteClipboard()) {
              return true;
            }
            const frame = deps.acquireFrame();
            if (frame === null || !deps.isFrameCurrent(frame)) {
              return true;
            }
            const synthetic = createSyntheticEvent("copy");
            if (deps.editor.dispatchCommand(COPY_COMMAND, synthetic.event)) {
              deps.editor.update(() => {
                writeTransferToSystemClipboard(synthetic.transfer);
              });
            }
            return true;
          },
          COMMAND_PRIORITY_BEFORE_CRITICAL,
        ),
        deps.editor.registerCommand(
          CUT_COMMAND,
          (event) => {
            if (event !== null) {
              if ($isEventFromEmbeddedInput(event)) return false;
              return (
                !deps.editor.isEditable() ||
                ("clipboardData" in event && event.clipboardData === null)
              );
            }
            // Programmatic CUT_COMMAND(null) must never fall through to DOM-only
            // copyToClipboard(editor, null), which drops the clipboard payload
            // while still deleting the user's selected content.
            if (
              !deps.canInteract() ||
              !deps.editor.isEditable() ||
              !canWriteClipboard()
            ) {
              return true;
            }
            const frame = deps.acquireFrame();
            if (
              frame === null ||
              !deps.isFrameCurrent(frame) ||
              !deps.canEditFrameSelection(frame) ||
              !deps.canMutateFrameSelection(frame)
            ) {
              return true;
            }
            clearInputReceipt();
            deps.resetTransientText();
            const synthetic = createSyntheticEvent("cut");
            runProgrammaticCanvasCut(
              frame,
              synthetic.event,
              synthetic.transfer,
            );
            deps.publishCaretAffinity(null);
            deps.resetKeyboardNavigation();
            return true;
          },
          COMMAND_PRIORITY_BEFORE_CRITICAL,
        ),
        deps.editor.registerCommand(
          PASTE_COMMAND,
          (event) =>
            !$isEventFromEmbeddedInput(event) && !deps.editor.isEditable(),
          COMMAND_PRIORITY_BEFORE_CRITICAL,
        ),
      );
    },
    clearInputReceipt,
    hasActiveCompositionLease(): boolean {
      return (
        deps.composition.isComposing() || structuralCompositionLease !== null
      );
    },
    hasStructuralCompositionLease(): boolean {
      return structuralCompositionLease !== null;
    },
    invalidateComposition,
    cleanupAfterFailure(): readonly unknown[] {
      clearInputReceipt();
      structuralCompositionLease = null;
      const cleanupErrors: unknown[] = [];
      try {
        deps.composition.cancel();
      } catch (error) {
        cleanupErrors.push(error);
      }
      try {
        deps.onCompositionActivityChange(null);
      } catch (error) {
        cleanupErrors.push(error);
      }
      try {
        deps.resetTransientText();
      } catch (error) {
        cleanupErrors.push(error);
      }
      return Object.freeze(cleanupErrors);
    },
    onCompositionStart(): void {
      imeDebug?.("controller.composition-start", {
        canInteract: deps.canInteract(),
        editable: deps.editor.isEditable(),
        composition: compositionDebugSnapshot(),
      });
      if (!deps.canInteract()) {
        return;
      }
      clearInputReceipt();
      structuralCompositionLease = null;
      deps.resetKeyboardNavigation();
      if (deps.editor.isEditable()) {
        ensureHeadlessRangeSelection(deps.editor);
      }
      const frame = deps.acquireFrame();
      if (frame === null) {
        imeDebug?.("controller.composition-start-rejected", {
          reason: "frame-unavailable",
          composition: compositionDebugSnapshot(),
        });
        return;
      }
      if (!deps.canComposeFrame(frame)) {
        if (
          deps.canEditFrameSelection(frame) &&
          canFallbackStructuralComposition(frame)
        ) {
          const structuralBookmark = readStructuralCompositionBookmark(frame);
          if (structuralBookmark === null) {
            return;
          }
          structuralCompositionLease = structuralBookmark;
          imeDebug?.("controller.composition-began", {
            kind: "structural",
            frameSequence: frame.sequence,
            anchorKey: structuralBookmark.anchor.key,
            anchorOffset: structuralBookmark.anchor.offset,
            focusKey: structuralBookmark.focus.key,
            focusOffset: structuralBookmark.focus.offset,
          });
          deps.onCompositionActivityChange({
            preedit: "",
            range: Object.freeze({
              anchor: structuralBookmark.anchor,
              focus: structuralBookmark.focus,
            }),
          });
          deps.onCaretActivity();
          deps.schedulePaint();
        }
        return;
      }
      const bookmark = readCompositionBookmark(frame);
      if (bookmark === null || !deps.composition.begin(bookmark)) {
        imeDebug?.("controller.composition-start-rejected", {
          reason: bookmark === null ? "bookmark-unavailable" : "session-busy",
          frameSequence: frame.sequence,
        });
        return;
      }
      imeDebug?.("controller.composition-began", {
        kind: "visual-draft",
        frameSequence: frame.sequence,
        blockKey: bookmark.blockKey,
        startOffset: bookmark.startOffset,
        endOffset: bookmark.endOffset,
        anchorKey: bookmark.anchor.key,
        anchorOffset: bookmark.anchor.offset,
        focusKey: bookmark.focus.key,
        focusOffset: bookmark.focus.offset,
        composition: compositionDebugSnapshot(),
      });
      deps.onCompositionActivityChange({
        preedit: "",
        range: Object.freeze({
          anchor: bookmark.anchor,
          focus: bookmark.focus,
        }),
      });
      deps.onCaretActivity();
      flushInputPresentation();
    },
    onCompositionUpdate(event: CanvasNativeCompositionEvent): void {
      imeDebug?.("controller.composition-update", {
        textLength: event.text.length,
        composition: compositionDebugSnapshot(),
        structuralLease: structuralCompositionLease !== null,
      });
      const structuralLease = structuralCompositionLease;
      if (structuralLease !== null) {
        const frame = deps.acquireFrame();
        if (
          !deps.canInteract() ||
          frame === null ||
          !deps.canEditFrameSelection(frame) ||
          !canFallbackStructuralComposition(frame) ||
          !isCompositionBookmarkCurrent(frame.editorState, structuralLease)
        ) {
          invalidateComposition(event.text);
          return;
        }
        deps.onCompositionActivityChange({
          preedit: event.text,
          range: Object.freeze({
            anchor: structuralLease.anchor,
            focus: structuralLease.focus,
          }),
        });
        imeDebug?.("controller.composition-draft-updated", {
          kind: "structural",
          frameSequence: frame.sequence,
          preeditLength: event.text.length,
        });
        deps.onCaretActivity();
        return;
      }
      const frame = deps.acquireFrame();
      const canInteract = deps.canInteract();
      const canCompose = frame !== null && deps.canComposeFrame(frame);
      const sessionComposing = deps.composition.isComposing();
      if (!canInteract || frame === null || !canCompose || !sessionComposing) {
        imeDebug?.("controller.composition-update-rejected", {
          reason: !canInteract
            ? "interaction-unavailable"
            : frame === null
              ? "frame-unavailable"
              : !canCompose
                ? "selection-not-composable"
                : "session-idle",
          frameSequence: frame?.sequence ?? null,
          composition: compositionDebugSnapshot(),
        });
        return;
      }
      const preedit = event.text;
      deps.composition.updatePreedit(preedit);
      const snapshot = deps.composition.getSnapshot();
      if (snapshot.status === "composing") {
        deps.onCompositionActivityChange({
          preedit,
          range: Object.freeze({
            anchor: snapshot.bookmark.anchor,
            focus: snapshot.bookmark.focus,
          }),
        });
        imeDebug?.("controller.composition-draft-updated", {
          kind: "visual-draft",
          frameSequence: frame.sequence,
          blockKey: snapshot.bookmark.blockKey,
          startOffset: snapshot.bookmark.startOffset,
          endOffset: snapshot.bookmark.endOffset,
          preeditLength: snapshot.preedit.length,
          draftRevision: snapshot.revision,
          compositionSessionId: snapshot.sessionId,
        });
        deps.onCaretActivity();
      }
      flushInputPresentation();
    },
    onCompositionEnd(event: CanvasNativeCompositionEvent): void {
      const finalText = event.text;
      imeDebug?.("controller.composition-end", {
        finalTextLength: finalText.length,
        composition: compositionDebugSnapshot(),
        structuralLease: structuralCompositionLease !== null,
      });
      const structuralLease = structuralCompositionLease;
      if (structuralLease !== null) {
        structuralCompositionLease = null;
        deps.resetTransientText();
        const frame = deps.acquireFrame();
        if (
          !deps.canInteract() ||
          frame === null ||
          !deps.canEditFrameSelection(frame) ||
          !canFallbackStructuralComposition(frame) ||
          !isCompositionBookmarkCurrent(frame.editorState, structuralLease)
        ) {
          invalidateComposition(finalText);
          return;
        }
        const committed =
          finalText.length > 0 &&
          deps.canInteract() &&
          commitCompositionToLexical(deps.editor, {
            finalText,
            bookmark: structuralLease,
          });
        imeDebug?.("controller.composition-ended", {
          kind: "structural",
          frameSequence: frame.sequence,
          finalTextLength: finalText.length,
          committed,
        });
        if (committed) {
          deps.onCaretActivity();
          deps.publishCaretAffinity(null);
          deps.resetKeyboardNavigation();
          setPendingInputReceipt({
            source: "composition",
            inputType: "insertCompositionText",
            data: finalText,
          });
        } else {
          clearInputReceipt();
        }
        deps.onCompositionActivityChange(null);
        flushInputPresentation();
        return;
      }
      const frame = deps.acquireFrame();
      if (
        !deps.canInteract() ||
        frame === null ||
        !deps.canComposeFrame(frame)
      ) {
        invalidateComposition(finalText);
        flushInputPresentation();
        return;
      }
      const result = deps.composition.end(finalText);
      deps.resetTransientText();
      if (
        result === null ||
        !deps.canInteract() ||
        !isCompositionBookmarkCurrent(frame.editorState, result.bookmark)
      ) {
        invalidateComposition(finalText);
        flushInputPresentation();
        return;
      }
      const committed =
        result.finalText.length > 0 &&
        deps.canInteract() &&
        commitCompositionToLexical(deps.editor, result);
      imeDebug?.("controller.composition-ended", {
        kind: "visual-draft",
        frameSequence: frame.sequence,
        blockKey: result.bookmark.blockKey,
        startOffset: result.bookmark.startOffset,
        endOffset: result.bookmark.endOffset,
        finalTextLength: result.finalText.length,
        committed,
      });
      if (committed) {
        deps.onCaretActivity();
        deps.publishCaretAffinity(null);
        deps.resetKeyboardNavigation();
        setPendingInputReceipt({
          source: "composition",
          inputType: "insertCompositionText",
          data: result.finalText,
        });
      } else {
        clearInputReceipt();
      }
      deps.onCompositionActivityChange(null);
      flushInputPresentation();
    },
    onImeInput(event: CanvasNativeTextEditEvent): void {
      imeDebug?.("controller.input", {
        inputType: event.inputType,
        dataLength: event.data?.length ?? null,
        textLength: event.text.length,
        isComposing: event.isComposing,
        composition: compositionDebugSnapshot(),
        pendingReceipt: inputReceiptSnapshot(pendingInputReceipt),
        suppressedTail: inputReceiptSnapshot(suppressedInputTail),
      });
      if (deps.editor.isEditable()) {
        ensureHeadlessRangeSelection(deps.editor);
      }
      const frame = deps.acquireFrame();
      const canInteract = deps.canInteract();
      const canEditSelection =
        frame !== null && deps.canEditFrameSelection(frame);
      if (!canInteract || frame === null || !canEditSelection) {
        imeDebug?.("controller.input-discarded", {
          reason: !canInteract
            ? "interaction-unavailable"
            : frame === null
              ? "frame-unavailable"
              : "selection-not-editable",
          frameSequence: frame?.sequence ?? null,
          inputType: event.inputType,
          dataLength: event.data?.length ?? null,
          normalizedTextLength: event.text.length,
          composition: compositionDebugSnapshot(),
        });
        deps.resetTransientText();
        return;
      }
      const suppressed = suppressedInputTail;
      if (suppressed !== null) {
        suppressedInputTail = null;
        if (matchesInputReceipt(event, suppressed)) {
          imeDebug?.("controller.input-tail-consumed", {
            source: "suppressed-tail",
            inputType: event.inputType,
            textLength: event.text.length,
          });
          clearInputReceipt();
          deps.resetTransientText();
          return;
        }
      }
      const receipt = pendingInputReceipt;
      if (receipt !== null) {
        pendingInputReceipt = null;
        if (matchesInputReceipt(event, receipt)) {
          imeDebug?.("controller.input-tail-consumed", {
            source: "pending-receipt",
            inputType: event.inputType,
            textLength: event.text.length,
          });
          clearInputReceipt();
          deps.resetTransientText();
          return;
        }
      }
      const structuralLease = structuralCompositionLease;
      if (structuralLease !== null) {
        if (!isCompositionBookmarkCurrent(frame.editorState, structuralLease)) {
          event.preventDefault();
          invalidateComposition(event.data);
        }
        return;
      }
      if (
        (event.isComposing || event.inputType.includes("Composition")) &&
        !deps.composition.isComposing()
      ) {
        imeDebug?.("controller.input-discarded", {
          reason: "composition-tail-without-session",
          inputType: event.inputType,
          textLength: event.text.length,
        });
        deps.resetTransientText();
        return;
      }
      if (deps.composition.isComposing()) {
        deps.composition.updatePreedit(event.text);
        const snapshot = deps.composition.getSnapshot();
        if (snapshot.status === "composing") {
          deps.onCompositionActivityChange({
            preedit: snapshot.preedit,
            range: Object.freeze({
              anchor: snapshot.bookmark.anchor,
              focus: snapshot.bookmark.focus,
            }),
          });
          deps.onCaretActivity();
          imeDebug?.("controller.composition-input-applied", {
            inputType: event.inputType,
            dataLength: event.data?.length ?? null,
            normalizedTextLength: event.text.length,
            composition: compositionDebugSnapshot(),
          });
        }
        flushInputPresentation();
        return;
      }
      if (!deps.canMutateFrameSelection(frame)) {
        event.preventDefault();
        deps.resetTransientText();
        return;
      }
      const value = event.text;
      deps.resetTransientText();
      if (
        value.length === 0 ||
        dispatchHeadlessControlledTextInsertion(deps.editor, value, frame) ===
          null
      ) {
        imeDebug?.("controller.input-not-committed", {
          inputType: event.inputType,
          textLength: value.length,
          frameSequence: frame.sequence,
        });
        return;
      }
      imeDebug?.("controller.input-committed", {
        inputType: event.inputType,
        textLength: value.length,
        frameSequence: frame.sequence,
      });
      deps.onCaretActivity();
      deps.publishCaretAffinity(null);
      deps.resetKeyboardNavigation();
      flushInputPresentation();
    },
    onCopy(event: ClipboardEvent): void {
      if (!deps.canInteract()) {
        return;
      }
      const frame = deps.acquireFrame();
      if (frame === null || !deps.isFrameCurrent(frame)) {
        return;
      }
      deps.dispatch(COPY_COMMAND, event);
    },
    onCut(event: ClipboardEvent): void {
      if (!deps.canInteract()) {
        return;
      }
      const frame = deps.acquireFrame();
      if (frame === null || !deps.isFrameCurrent(frame)) {
        return;
      }
      event.preventDefault();
      clearInputReceipt();
      deps.resetTransientText();
      if (
        !deps.canEditFrameSelection(frame) ||
        !deps.canMutateFrameSelection(frame)
      ) {
        return;
      }
      dispatchCanvasCut(frame, event);
      deps.publishCaretAffinity(null);
      deps.resetKeyboardNavigation();
      if (deps.editor.getEditorState() !== frame.editorState) {
        flushInputPresentation();
      }
    },
    onPaste(event: ClipboardEvent): void {
      if (!deps.canInteract()) {
        return;
      }
      const frame = deps.acquireFrame();
      if (frame === null || !deps.isFrameCurrent(frame)) {
        return;
      }
      event.preventDefault();
      clearInputReceipt();
      deps.resetTransientText();
      if (
        !deps.canEditFrameSelection(frame) ||
        !deps.canMutateFrameSelection(frame)
      ) {
        return;
      }
      deps.dispatch(PASTE_COMMAND, event);
      deps.publishCaretAffinity(null);
      deps.resetKeyboardNavigation();
      if (deps.editor.getEditorState() !== frame.editorState) {
        flushInputPresentation();
      }
    },
    onBeforeInput(event: CanvasNativeTextEditEvent): void {
      imeDebug?.("controller.beforeinput", {
        inputType: event.inputType,
        dataLength: event.data?.length ?? null,
        textLength: event.text.length,
        isComposing: event.isComposing,
        composition: compositionDebugSnapshot(),
        pendingReceipt: inputReceiptSnapshot(pendingInputReceipt),
        suppressedTail: inputReceiptSnapshot(suppressedInputTail),
      });
      if (deps.editor.isEditable()) {
        ensureHeadlessRangeSelection(deps.editor);
      }
      const frame = deps.acquireFrame();
      if (!deps.canInteract() || frame === null) {
        return;
      }

      const receipt = pendingInputReceipt;
      if (
        receipt?.source === "composition" &&
        matchesInputReceipt(event, receipt)
      ) {
        event.preventDefault();
        deps.resetTransientText();
        pendingInputReceipt = null;
        suppressedInputTail = receipt;
        imeDebug?.("controller.beforeinput-tail-suppressed", {
          inputType: event.inputType,
          textLength: event.text.length,
          receipt: inputReceiptSnapshot(receipt),
        });
        return;
      }
      pendingInputReceipt = null;

      if (event.isComposing || deps.composition.isComposing()) {
        const structuralLease = structuralCompositionLease;
        if (structuralLease !== null) {
          if (
            !isCompositionBookmarkCurrent(frame.editorState, structuralLease)
          ) {
            event.preventDefault();
            invalidateComposition(event.data);
          }
          return;
        }
        if (!deps.canComposeFrame(frame)) {
          event.preventDefault();
          invalidateComposition(event.data);
        }
        return;
      }
      if (!deps.canEditFrameSelection(frame)) {
        event.preventDefault();
        deps.resetTransientText();
        return;
      }
      if (
        deps.isWholeOwnerSelection(frame) &&
        /^(?:insert|format)/u.test(event.inputType)
      ) {
        event.preventDefault();
        deps.resetTransientText();
        return;
      }
      if (
        !deps.canMutateFrameSelection(frame) &&
        /^(?:insert|delete|format)/u.test(event.inputType)
      ) {
        event.preventDefault();
        deps.resetTransientText();
        return;
      }

      let handled = false;
      switch (event.inputType) {
        case "insertText":
        case "insertReplacementText":
          if (typeof event.data === "string" && event.data.length > 0) {
            handled =
              dispatchHeadlessControlledTextInsertion(
                deps.editor,
                event.data,
                frame,
              ) ?? true;
          }
          break;
        case "insertParagraph":
          handled =
            dispatchHeadlessCommandFromFrame(
              deps.editor,
              frame,
              INSERT_PARAGRAPH_COMMAND,
              undefined,
              true,
            ) ?? true;
          break;
        case "insertLineBreak":
          handled =
            dispatchHeadlessCommandFromFrame(
              deps.editor,
              frame,
              INSERT_LINE_BREAK_COMMAND,
              false,
              true,
            ) ?? true;
          break;
        case "deleteContentBackward":
          handled = deps.dispatchCanvasDeletion(frame, "backward", "character");
          break;
        case "deleteContentForward":
          handled = deps.dispatchCanvasDeletion(frame, "forward", "character");
          break;
        case "deleteWordBackward":
          handled = deps.dispatchCanvasDeletion(frame, "backward", "word");
          break;
        case "deleteWordForward":
          handled = deps.dispatchCanvasDeletion(frame, "forward", "word");
          break;
        case "historyUndo":
          handled = deps.dispatch(UNDO_COMMAND, undefined);
          break;
        case "historyRedo":
          handled = deps.dispatch(REDO_COMMAND, undefined);
          break;
      }

      if (handled) {
        event.preventDefault();
        deps.resetTransientText();
        deps.onCaretActivity();
        deps.publishCaretAffinity(null);
        deps.resetKeyboardNavigation();
        setPendingInputReceipt({
          source: "beforeinput",
          inputType: event.inputType,
          data: event.data,
        });
        flushInputPresentation();
      }
    },
  };
}
