import type { LexicalEditor } from "lexical";
const editors = new WeakSet<LexicalEditor>();
export function isImageCaptionEnabled(editor: LexicalEditor): boolean {
  return editors.has(editor);
}
export function registerImageCaptionCapability(
  editor: LexicalEditor,
): () => void {
  if (editors.has(editor))
    throw new Error("Image caption capability is already registered");
  editors.add(editor);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    editors.delete(editor);
  };
}
