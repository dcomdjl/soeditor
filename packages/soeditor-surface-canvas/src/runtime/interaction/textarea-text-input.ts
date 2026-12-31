import type {
  CanvasNativeCompositionEvent,
  CanvasNativeTextEditEvent,
  CanvasNativeTextInputBackend,
  CanvasTextInputGeometrySnapshot,
} from "./native-text-input.js";
import type { CanvasImeDebugLog } from "./ime-debug.js";

/** Create the cross-browser fallback backend for Canvas native text input. */
export function createCanvasTextareaTextInput(
  doc: Document,
  imeDebug: CanvasImeDebugLog | null = null,
): CanvasNativeTextInputBackend {
  const textarea = doc.createElement("textarea");
  // This is an IME/clipboard transport, not a semantic mirror of the editor.
  // Keep it out of the accessibility tree; public Canvas capabilities direct
  // semantic-accessibility consumers to the DOM Surface.
  textarea.setAttribute("aria-hidden", "true");
  textarea.autocomplete = "off";
  textarea.autocapitalize = "off";
  textarea.spellcheck = false;
  textarea.tabIndex = -1;
  textarea.rows = 1;
  textarea.wrap = "off";
  textarea.style.cssText =
    "position:absolute;left:0;top:0;width:1px;height:1px;box-sizing:border-box;padding:0;border:0;margin:0;outline:0;opacity:0;color:transparent;caret-color:transparent;background:transparent;font:inherit;line-height:1px;resize:none;overflow:hidden;white-space:pre;pointer-events:none;z-index:-1;";

  let unbind: (() => void) | null = null;
  let disposed = false;

  const assertUsable = (): void => {
    if (disposed) {
      throw new Error("Canvas textarea input backend is disposed");
    }
  };

  return {
    kind: "textarea-proxy",
    focusTarget: textarea,
    ownedNodes: Object.freeze([textarea]),
    bind(handlers): () => void {
      assertUsable();
      if (unbind !== null) {
        throw new Error("Canvas textarea input backend is already bound");
      }
      const onBeforeInput = (event: InputEvent): void => {
        const bufferLengthBefore = textarea.value.length;
        const normalized = normalizeTextEditEvent(
          "beforeinput",
          event,
          textarea,
        );
        logNativeTextEditEvent(
          "beforeinput",
          event,
          bufferLengthBefore,
          normalized,
          imeDebug,
        );
        handlers.beforeInput(normalized);
        logNativeEventHandled("beforeinput", event, textarea, imeDebug);
      };
      const onInput = (event: InputEvent): void => {
        const bufferLengthBefore = textarea.value.length;
        const normalized = normalizeTextEditEvent("input", event, textarea);
        logNativeTextEditEvent(
          "input",
          event,
          bufferLengthBefore,
          normalized,
          imeDebug,
        );
        handlers.input(normalized);
        logNativeEventHandled("input", event, textarea, imeDebug);
      };
      const onCompositionStart = (event: CompositionEvent): void => {
        const bufferLengthBefore = textarea.value.length;
        logNativeCompositionEvent(
          "compositionstart",
          event,
          bufferLengthBefore,
          imeDebug,
        );
        handlers.compositionStart(normalizeCompositionEvent(event, textarea));
        logNativeEventHandled("compositionstart", event, textarea, imeDebug);
      };
      const onCompositionUpdate = (event: CompositionEvent): void => {
        const bufferLengthBefore = textarea.value.length;
        logNativeCompositionEvent(
          "compositionupdate",
          event,
          bufferLengthBefore,
          imeDebug,
        );
        handlers.compositionUpdate(normalizeCompositionEvent(event, textarea));
        logNativeEventHandled("compositionupdate", event, textarea, imeDebug);
      };
      const onCompositionEnd = (event: CompositionEvent): void => {
        const bufferLengthBefore = textarea.value.length;
        logNativeCompositionEvent(
          "compositionend",
          event,
          bufferLengthBefore,
          imeDebug,
        );
        handlers.compositionEnd(normalizeCompositionEvent(event, textarea));
        logNativeEventHandled("compositionend", event, textarea, imeDebug);
      };
      const onCopy = (event: ClipboardEvent): void => handlers.copy(event);
      const onCut = (event: ClipboardEvent): void => handlers.cut(event);
      const onPaste = (event: ClipboardEvent): void => handlers.paste(event);

      textarea.addEventListener("beforeinput", onBeforeInput);
      textarea.addEventListener("input", onInput);
      textarea.addEventListener("compositionstart", onCompositionStart);
      textarea.addEventListener("compositionupdate", onCompositionUpdate);
      textarea.addEventListener("compositionend", onCompositionEnd);
      textarea.addEventListener("copy", onCopy);
      textarea.addEventListener("cut", onCut);
      textarea.addEventListener("paste", onPaste);

      let connected = true;
      unbind = (): void => {
        if (!connected) {
          return;
        }
        connected = false;
        textarea.removeEventListener("beforeinput", onBeforeInput);
        textarea.removeEventListener("input", onInput);
        textarea.removeEventListener("compositionstart", onCompositionStart);
        textarea.removeEventListener("compositionupdate", onCompositionUpdate);
        textarea.removeEventListener("compositionend", onCompositionEnd);
        textarea.removeEventListener("copy", onCopy);
        textarea.removeEventListener("cut", onCut);
        textarea.removeEventListener("paste", onPaste);
        if (unbind !== null) {
          unbind = null;
        }
      };
      return unbind;
    },
    focus(options): void {
      assertUsable();
      textarea.focus(options);
    },
    blur(): void {
      if (!disposed) {
        textarea.blur();
      }
    },
    resetTransientText(): void {
      if (!disposed) {
        textarea.value = "";
      }
    },
    updateGeometry(snapshot): void {
      assertUsable();
      if (snapshot === null) {
        delete textarea.dataset.soeditorTextInputGeometry;
        resetTextareaGeometry(textarea);
        return;
      }
      placeTextareaAtCaret(textarea, snapshot);
      textarea.dataset.soeditorTextInputGeometry = "accepted";
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      unbind?.();
      unbind = null;
      disposed = true;
      textarea.value = "";
      textarea.remove();
    },
  };
}

function normalizeTextEditEvent(
  phase: "beforeinput" | "input",
  event: InputEvent,
  textarea: HTMLTextAreaElement,
): CanvasNativeTextEditEvent {
  return Object.freeze({
    inputType: event.inputType,
    data: event.data,
    // `InputEvent.data` is an edit payload and may be empty or incremental
    // during IME. After the native `input` event the dedicated textarea value
    // is the complete current composition buffer and is the only safe draft
    // snapshot. `beforeinput` remains intent-only and must not read a future
    // control value.
    text:
      phase === "input" && isCompositionTextEdit(event)
        ? textarea.value
        : typeof event.data === "string"
          ? event.data
          : textarea.value,
    isComposing: event.isComposing,
    preventDefault: () => event.preventDefault(),
  });
}

function isCompositionTextEdit(event: InputEvent): boolean {
  return event.isComposing || event.inputType.includes("Composition");
}

function normalizeCompositionEvent(
  event: CompositionEvent,
  textarea: HTMLTextAreaElement,
): CanvasNativeCompositionEvent {
  return Object.freeze({
    text: typeof event.data === "string" ? event.data : textarea.value,
    preventDefault: () => event.preventDefault(),
  });
}

function logNativeTextEditEvent(
  phase: "beforeinput" | "input",
  event: InputEvent,
  bufferLengthBefore: number,
  normalized: CanvasNativeTextEditEvent,
  imeDebug: CanvasImeDebugLog | null,
): void {
  if (imeDebug === null) return;
  const normalizedTextSource =
    phase === "input" && isCompositionTextEdit(event)
      ? "native-buffer"
      : typeof event.data === "string"
        ? "event-data"
        : "native-buffer-fallback";
  imeDebug?.(`native.${phase}`, {
    inputType: event.inputType,
    isComposing: event.isComposing,
    isTrusted: event.isTrusted,
    dataKind: typeof event.data,
    dataLength: typeof event.data === "string" ? event.data.length : null,
    bufferLengthBefore,
    normalizedTextSource,
    normalizedTextLength: normalized.text.length,
    eventTimeStamp: finiteEventTimeStamp(event.timeStamp),
  });
}

function logNativeCompositionEvent(
  phase: "compositionstart" | "compositionupdate" | "compositionend",
  event: CompositionEvent,
  bufferLengthBefore: number,
  imeDebug: CanvasImeDebugLog | null,
): void {
  imeDebug?.(`native.${phase}`, {
    isTrusted: event.isTrusted,
    dataKind: typeof event.data,
    dataLength: typeof event.data === "string" ? event.data.length : null,
    bufferLengthBefore,
    usedBufferFallback: typeof event.data !== "string",
    eventTimeStamp: finiteEventTimeStamp(event.timeStamp),
  });
}

function logNativeEventHandled(
  phase:
    | "beforeinput"
    | "input"
    | "compositionstart"
    | "compositionupdate"
    | "compositionend",
  event: InputEvent | CompositionEvent,
  textarea: HTMLTextAreaElement,
  imeDebug: CanvasImeDebugLog | null,
): void {
  imeDebug?.(`native.${phase}-handled`, {
    defaultPrevented: event.defaultPrevented,
    bufferLengthAfter: textarea.value.length,
  });
}

function finiteEventTimeStamp(value: number): number | null {
  return Number.isFinite(value) ? Math.round(value * 1000) / 1000 : null;
}

function placeTextareaAtCaret(
  textarea: HTMLTextAreaElement,
  snapshot: CanvasTextInputGeometrySnapshot,
): void {
  const caret = snapshot.caretHostCssRect;
  const width = Math.max(1, caret.width);
  const height = Math.max(1, caret.height);
  textarea.style.left = `${caret.x}px`;
  textarea.style.top = `${caret.y}px`;
  textarea.style.width = `${width}px`;
  textarea.style.height = `${height}px`;
  textarea.style.lineHeight = `${height}px`;
}

function resetTextareaGeometry(textarea: HTMLTextAreaElement): void {
  textarea.style.left = "0px";
  textarea.style.top = "0px";
  textarea.style.width = "1px";
  textarea.style.height = "1px";
  textarea.style.lineHeight = "1px";
}
