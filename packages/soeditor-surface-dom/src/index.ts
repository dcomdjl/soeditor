import type { LexicalEditor } from "lexical";

import { mountEditorSurface } from "@soeditor/core/surface";

import { attachDomSurface as createDomSurfaceRuntime } from "./runtime/attach.js";
import type { DomAttachTarget, DomSurface } from "./types.js";

/** Canonical DOM Surface entrypoint. */
export function attachDomSurface(
  editor: LexicalEditor,
  target: DomAttachTarget,
): DomSurface {
  return mountEditorSurface(
    editor,
    { kind: "dom", storage: "native-editor-state" },
    (composition, reportTerminalFailure) =>
      createDomSurfaceRuntime(
        editor,
        target.root,
        composition,
        reportTerminalFailure,
      ),
  );
}

export type { DomAttachTarget, DomSurface } from "./types.js";
