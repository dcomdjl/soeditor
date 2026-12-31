import type { EditorSurface } from "@soeditor/core/surface";

export interface DomAttachTarget {
  readonly mode: "dom";
  readonly root: HTMLElement;
}

export interface DomSurface extends EditorSurface {
  readonly kind: "dom";
}
