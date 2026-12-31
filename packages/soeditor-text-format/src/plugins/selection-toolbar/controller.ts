import {
  $getSelection,
  $getEditor,
  $isRangeSelection,
  HISTORY_PUSH_TAG,
  SKIP_SELECTION_FOCUS_TAG,
  isCurrentlyReadOnlyMode,
  type LexicalEditor,
} from "lexical";
import {
  getSurfaceCompositionSource,
  isEditorComposing,
} from "@soeditor/core/surface";
import {
  $getTextFormatSnapshot,
  $setTextFormat,
  type TextFormat,
  type TextFormatSnapshot,
} from "../../editing/format.js";
import type {
  TextFormatToolbarAction,
  TextFormatToolbarActionPresentation,
} from "../../editing/toolbar-actions.js";
import { getTextFormatToolbarActionRegistry } from "../../editing/toolbar-actions.js";
import {
  resolveTextFormatToolbarRect,
  type TextFormatToolbarRect,
} from "./geometry.js";

export interface TextFormatToolbarSnapshot {
  readonly sessionId: number;
  readonly formats: TextFormatSnapshot;
  readonly canFormat: boolean;
  readonly actions: readonly TextFormatToolbarActionPresentation[];
}
export interface TextFormatToolbarMountOptions {
  readonly container: HTMLElement;
  readonly surfaceMode: "dom" | "canvas";
  /** Called inside a Lexical read/update. Product command policies remain authoritative. */
  readonly canFormatSelection?: () => boolean;
}
export type TextFormatCommitResult =
  | Readonly<{ status: "committed" }>
  | Readonly<{
      status: "rejected";
      reason: "stale-selection" | "unavailable" | "command-rejected";
    }>;
export type TextFormatToolbarController = ReturnType<
  typeof createTextFormatToolbarController
>;
export type TextFormatToolbarActionResult =
  | Readonly<{ status: "executed"; focus: "preserve" | "handoff" }>
  | Readonly<{
      status: "rejected";
      reason: "stale-selection" | "unavailable" | "action-rejected";
    }>;

function $selectionKey(): string | null {
  const selection = $getSelection();
  return !$isRangeSelection(selection) || selection.isCollapsed()
    ? null
    : JSON.stringify([
        selection.anchor.key,
        selection.anchor.offset,
        selection.anchor.type,
        selection.focus.key,
        selection.focus.offset,
        selection.focus.type,
      ]);
}
let nextOwner = 0;

export function createTextFormatToolbarController(editor: LexicalEditor) {
  const actions = getTextFormatToolbarActionRegistry(editor);
  const composition = getSurfaceCompositionSource(editor);
  const isComposing = () => isEditorComposing(editor);
  const ownerId = `text-format-toolbar-${++nextOwner}`;
  const ownsTarget = (target: EventTarget | null): boolean => {
    const element = target as Element | null;
    return (
      typeof element?.closest === "function" &&
      element
        .closest("[data-text-format-toolbar-owner]")
        ?.getAttribute("data-text-format-toolbar-owner") === ownerId
    );
  };
  const listeners = new Set<() => void>();
  let snapshot: TextFormatToolbarSnapshot | null = null;
  let key: string | null = null;
  let dismissedKey: string | null = null;
  let session = 0;
  let actionRevision = actions.getRevision();
  let disposed = false;
  let options: TextFormatToolbarMountOptions | null = null;
  let cleanup: (() => void) | null = null;
  let dragging = false;
  let active = false;
  const publish = (next: TextFormatToolbarSnapshot | null) => {
    if (JSON.stringify(snapshot) === JSON.stringify(next)) return;
    snapshot = next === null ? null : Object.freeze(next);
    for (const listener of [...listeners])
      if (listeners.has(listener)) listener();
  };
  const close = () => {
    dismissedKey = key;
    publish(null);
  };
  const refresh = () => {
    if (options === null) return;
    const next = editor.read("latest", (): TextFormatToolbarSnapshot | null => {
      const nextKey = $selectionKey();
      if (nextKey !== key) {
        key = nextKey;
        dismissedKey = null;
        session++;
      }
      if (actionRevision !== actions.getRevision()) {
        actionRevision = actions.getRevision();
        session++;
      }
      const formats = $getTextFormatSnapshot();
      return key === null ||
        formats === null ||
        key === dismissedKey ||
        !active ||
        dragging ||
        isComposing()
        ? null
        : {
            sessionId: session,
            formats,
            canFormat:
              editor.isEditable() && (options?.canFormatSelection?.() ?? true),
            actions: Object.freeze(
              actions.getActions().map((action) =>
                Object.freeze({
                  id: action.id,
                  label: action.label,
                  ...(action.icon === undefined ? {} : { icon: action.icon }),
                  enabled:
                    (editor.isEditable() || action.allowReadonly === true) &&
                    (action.isEnabled?.() ?? true),
                  focus: action.focus ?? "preserve",
                }),
              ),
            ),
          };
    });
    publish(next);
  };
  return {
    ownerId,
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      if (disposed) throw new Error("Text format controller is disposed");
      const subscription = () => listener();
      listeners.add(subscription);
      return () => {
        listeners.delete(subscription);
      };
    },
    close,
    getAnchorRect: (): TextFormatToolbarRect | null =>
      snapshot === null || options === null
        ? null
        : resolveTextFormatToolbarRect(
            editor,
            options.container,
            options.surfaceMode,
          ),
    commit(
      format: TextFormat,
      expectedSession: number,
    ): TextFormatCommitResult {
      if (disposed || options === null || snapshot === null)
        return { status: "rejected", reason: "stale-selection" };
      let result: TextFormatCommitResult = {
        status: "rejected",
        reason: "stale-selection",
      };
      editor.update(
        () => {
          if (
            snapshot === null ||
            snapshot.sessionId !== expectedSession ||
            $selectionKey() !== key
          )
            return;
          if (
            !active ||
            options === null ||
            !editor.isEditable() ||
            isComposing() ||
            !(options.canFormatSelection?.() ?? true)
          ) {
            result = { status: "rejected", reason: "unavailable" };
            return;
          }
          const formats = $getTextFormatSnapshot();
          if (formats === null) return;
          result = $setTextFormat(editor, format, formats[format] !== "on")
            ? { status: "committed" }
            : { status: "rejected", reason: "command-rejected" };
        },
        { discrete: true, tag: [HISTORY_PUSH_TAG, SKIP_SELECTION_FOCUS_TAG] },
      );
      return result;
    },
    runAction(
      id: string,
      expectedSession: number,
    ): TextFormatToolbarActionResult {
      if (disposed || options === null || snapshot === null)
        return { status: "rejected", reason: "stale-selection" };
      assertStandaloneAction();
      const candidate: {
        action: TextFormatToolbarAction | "stale-selection" | "unavailable";
      } = { action: "unavailable" };
      let allowed = true;
      try {
        editor.update(
          () => {
            if (!allowed) return;
            candidate.action = (() => {
              if (
                snapshot === null ||
                snapshot.sessionId !== expectedSession ||
                $selectionKey() !== key ||
                actions.getRevision() !== actionRevision
              ) {
                return "stale-selection";
              }
              const current = actions.getAction(id);
              if (
                !active ||
                dragging ||
                options === null ||
                isComposing() ||
                current === undefined ||
                (!editor.isEditable() && current.allowReadonly !== true) ||
                !(current.isEnabled?.() ?? true)
              ) {
                return "unavailable";
              }
              return current;
            })();
          },
          { discrete: true, tag: SKIP_SELECTION_FOCUS_TAG },
        );
      } finally {
        // Commit observers can enqueue updates without an active Lexical read;
        // a synchronous toolbar API must never execute later from that queue.
        allowed = false;
      }
      const action = candidate.action;
      if (typeof action === "string")
        return { status: "rejected", reason: action };
      return action.execute(editor) === true
        ? { status: "executed", focus: action.focus ?? "preserve" }
        : { status: "rejected", reason: "action-rejected" };
    },
    mount(nextOptions: TextFormatToolbarMountOptions): () => void {
      if (disposed) throw new Error("Text format controller is disposed");
      if (cleanup !== null)
        throw new Error("Text format controller is already mounted");
      options = nextOptions;
      const { container } = nextOptions;
      const document = container.ownerDocument;
      const NodeType = document.defaultView?.Node;
      const inEditor = (target: EventTarget | null): boolean =>
        !!NodeType && target instanceof NodeType && container.contains(target);
      active = inEditor(document.activeElement);
      const pointerDown = (event: PointerEvent) => {
        if (ownsTarget(event.target)) return;
        if (inEditor(event.target)) {
          active = true;
          dragging = true;
          dismissedKey = null;
          publish(null);
        } else {
          active = false;
          close();
        }
      };
      const pointerEnd = () => {
        dragging = false;
        refresh();
      };
      const focusIn = (event: FocusEvent) => {
        if (ownsTarget(event.target)) return;
        active = inEditor(event.target);
        if (!active) close();
        else refresh();
      };
      const keyDown = (event: KeyboardEvent) => {
        // Ribbon buttons may preserve native editor focus while dismissing this
        // toolbar. The next editor-owned keyboard selection starts a new session.
        if (event.key !== "Escape" && inEditor(event.target)) active = true;
        if (
          event.key === "Escape" &&
          !event.defaultPrevented &&
          inEditor(event.target)
        )
          close();
      };
      const visibility = () => {
        if (document.visibilityState === "hidden") {
          active = false;
          close();
        }
      };
      const releases: Array<() => void> = [];
      let mounted = true;
      const unmount = () => {
        if (!mounted) return;
        mounted = false;
        const errors: unknown[] = [];
        for (const release of releases.splice(0).reverse()) {
          try {
            release();
          } catch (error) {
            errors.push(error);
          }
        }
        document.removeEventListener("pointerdown", pointerDown, true);
        document.removeEventListener("pointerup", pointerEnd);
        document.removeEventListener("pointercancel", pointerEnd);
        document.removeEventListener("focusin", focusIn);
        document.removeEventListener("keydown", keyDown);
        document.removeEventListener("visibilitychange", visibility);
        document.removeEventListener("fullscreenchange", close);
        options = null;
        cleanup = null;
        key = null;
        dismissedKey = null;
        active = false;
        dragging = false;
        publish(null);
        if (errors.length > 0)
          throw new AggregateError(
            errors,
            "Text format controller cleanup failed",
          );
      };
      cleanup = unmount;
      try {
        releases.push(editor.registerUpdateListener(refresh));
        releases.push(editor.registerEditableListener(refresh));
        releases.push(composition.subscribe(refresh));
        releases.push(actions.subscribe(refresh));
        document.addEventListener("pointerdown", pointerDown, true);
        document.addEventListener("pointerup", pointerEnd);
        document.addEventListener("pointercancel", pointerEnd);
        document.addEventListener("focusin", focusIn);
        document.addEventListener("keydown", keyDown);
        document.addEventListener("visibilitychange", visibility);
        document.addEventListener("fullscreenchange", close);
        refresh();
        return unmount;
      } catch (error) {
        try {
          unmount();
        } catch (cleanupError) {
          throw new AggregateError(
            [error, cleanupError],
            "Text format controller mount failed",
          );
        }
        throw error;
      }
    },
    unmount: () => cleanup?.(),
    dispose() {
      if (disposed) return;
      disposed = true;
      try {
        cleanup?.();
      } finally {
        listeners.clear();
      }
    },
  };
}

function assertStandaloneAction(): void {
  let active = isCurrentlyReadOnlyMode();
  try {
    $getEditor();
    active = true;
  } catch {
    /* No active Lexical context. */
  }
  if (active)
    throw new Error(
      "Text format toolbar actions must run outside a Lexical read/update context",
    );
}
