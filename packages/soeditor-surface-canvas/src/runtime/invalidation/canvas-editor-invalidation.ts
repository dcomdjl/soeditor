import { HISTORIC_TAG, type EditorState } from "lexical";

export type CanvasEditorInvalidationKind =
  "selection-only" | "layout" | "full-layout";

export interface CanvasEditorInvalidationReceipt {
  readonly kind: CanvasEditorInvalidationKind;
  readonly updateRevision: number;
  readonly rootOnlyDirty: boolean;
}

interface CanvasEditorUpdatePayload {
  readonly editorState: EditorState;
  readonly tags: ReadonlySet<string>;
  readonly dirtyLeaves: ReadonlySet<string>;
  readonly dirtyElements: ReadonlyMap<string, boolean>;
}

/**
 * Owns the mutable invalidation receipt between Lexical updates and the next
 * accepted Canvas presentation. It stores no document data: dirty identities
 * and EditorState references are disposable scheduling authority only.
 */
export function createCanvasEditorInvalidationState(): {
  getUpdateRevision(): number;
  getDirtyNodeKeys(): ReadonlySet<string>;
  hasDirtyNodes(): boolean;
  isFullLayoutForced(): boolean;
  getPendingSelectionEditorState(): EditorState | null;
  hasPendingSelectionEditorState(editorState: EditorState): boolean;
  recordUpdate(
    payload: CanvasEditorUpdatePayload,
    allowSelectionOnly: boolean,
  ): CanvasEditorInvalidationReceipt;
  acceptCandidate(editorState: EditorState, updateRevision: number): void;
  acceptSelectionOnly(editorState: EditorState): void;
  forceFullRefresh(): number;
} {
  let updateRevision = 0;
  let forceFullLayout = true;
  const dirtyNodeKeys = new Set<string>();
  let pendingSelectionEditorState: EditorState | null = null;

  return Object.freeze({
    getUpdateRevision: () => updateRevision,
    getDirtyNodeKeys: () => dirtyNodeKeys,
    hasDirtyNodes: () => dirtyNodeKeys.size > 0,
    isFullLayoutForced: () => forceFullLayout,
    getPendingSelectionEditorState: () => pendingSelectionEditorState,
    hasPendingSelectionEditorState: (editorState) =>
      pendingSelectionEditorState === editorState,

    recordUpdate(payload, allowSelectionOnly): CanvasEditorInvalidationReceipt {
      updateRevision += 1;
      const rootOnlyDirty =
        payload.dirtyLeaves.size === 0 &&
        payload.dirtyElements.size === 1 &&
        payload.dirtyElements.has("root");

      if (payload.tags.has(HISTORIC_TAG) || rootOnlyDirty) {
        pendingSelectionEditorState = null;
        forceFullLayout = true;
        dirtyNodeKeys.clear();
        return Object.freeze({
          kind: "full-layout",
          updateRevision,
          rootOnlyDirty,
        });
      }

      const selectionOnly =
        allowSelectionOnly &&
        payload.dirtyLeaves.size === 0 &&
        payload.dirtyElements.size === 0 &&
        dirtyNodeKeys.size === 0 &&
        !forceFullLayout;
      if (selectionOnly) {
        pendingSelectionEditorState = payload.editorState;
        return Object.freeze({
          kind: "selection-only",
          updateRevision,
          rootOnlyDirty,
        });
      }

      pendingSelectionEditorState = null;
      payload.dirtyLeaves.forEach((key) => dirtyNodeKeys.add(key));
      payload.dirtyElements.forEach((_intentional, key) => {
        if (key !== "root") {
          dirtyNodeKeys.add(key);
        }
      });
      return Object.freeze({
        kind: "layout",
        updateRevision,
        rootOnlyDirty,
      });
    },

    acceptCandidate(editorState, candidateUpdateRevision): void {
      if (pendingSelectionEditorState === editorState) {
        pendingSelectionEditorState = null;
      }
      if (updateRevision === candidateUpdateRevision) {
        dirtyNodeKeys.clear();
        forceFullLayout = false;
      }
    },

    acceptSelectionOnly(editorState): void {
      if (pendingSelectionEditorState === editorState) {
        pendingSelectionEditorState = null;
      }
    },

    forceFullRefresh(): number {
      updateRevision += 1;
      forceFullLayout = true;
      pendingSelectionEditorState = null;
      dirtyNodeKeys.clear();
      return updateRevision;
    },
  });
}
