import type { LexicalEditor } from "lexical";

export interface ImageResizeSnapshot {
  readonly activeTargetKey: string | null;
}

const IDLE: ImageResizeSnapshot = Object.freeze({ activeTargetKey: null });
const snapshots = new WeakMap<LexicalEditor, ImageResizeSnapshot>();
const subscriptions = new WeakMap<LexicalEditor, Set<() => void>>();

/** Observation only: Surface gesture sessions retain ownership of preview sizes. */
export function getImageResizeSnapshot(
  editor: LexicalEditor,
): ImageResizeSnapshot {
  return snapshots.get(editor) ?? IDLE;
}

export function subscribeImageResize(
  editor: LexicalEditor,
  listener: () => void,
): () => void {
  let listeners = subscriptions.get(editor);
  if (listeners === undefined) {
    listeners = new Set();
    subscriptions.set(editor, listeners);
  }
  const subscription = () => listener();
  listeners.add(subscription);
  return () => {
    listeners.delete(subscription);
    if (listeners.size === 0) subscriptions.delete(editor);
  };
}

export function publishImageResize(
  editor: LexicalEditor,
  activeTargetKey: string | null,
): void {
  if (getImageResizeSnapshot(editor).activeTargetKey === activeTargetKey)
    return;
  if (activeTargetKey === null) snapshots.delete(editor);
  else snapshots.set(editor, Object.freeze({ activeTargetKey }));
  for (const listener of subscriptions.get(editor) ?? []) listener();
}

const enabledEditors = new WeakSet<LexicalEditor>();
export function isImageResizeEnabled(editor: LexicalEditor): boolean {
  return enabledEditors.has(editor);
}
export function registerImageResizeCapability(
  editor: LexicalEditor,
): () => void {
  if (enabledEditors.has(editor))
    throw new Error("Image resize is already enabled");
  enabledEditors.add(editor);
  for (const listener of subscriptions.get(editor) ?? []) listener();
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    enabledEditors.delete(editor);
    publishImageResize(editor, null);
    for (const listener of subscriptions.get(editor) ?? []) listener();
  };
}
