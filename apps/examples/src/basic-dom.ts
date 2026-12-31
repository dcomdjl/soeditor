import { attachDomSurface } from "@soeditor/surface-dom";
import type { LexicalEditor } from "lexical";

export function mountDom(editor: LexicalEditor, root: HTMLElement) {
  return attachDomSurface(editor, { mode: "dom", root });
}
