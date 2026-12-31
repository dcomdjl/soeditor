import { getExtensionDependencyFromEditor } from "@lexical/extension";
import type { LexicalEditor } from "lexical";

import { registerTableDomControls } from "../../interaction/controls/dom-controller.js";
import { TableControlsPluginExtension } from "../../interaction/controls/extension.js";
import type { TableDomMountOptions } from "../../interaction/dom/overlay-container.js";
import { registerTableDomResize } from "../../interaction/resize/dom-controller.js";
import { TableResizePluginExtension } from "../../interaction/resize/extension.js";

export { mountTableAuthoringDom } from "./authoring.js";
export type { TableAuthoringDomOptions } from "./authoring.js";
export { readTableToolbarAnchor } from "./toolbar-geometry.js";
export type { TableToolbarRect } from "./toolbar-geometry.js";
export type { TableDomMountOptions } from "../../interaction/dom/overlay-container.js";

/** Install the DOM Controls view for the editor's Controls Extension plan. */
export function mountTableControlsDom(
  editor: LexicalEditor,
  options: TableDomMountOptions,
): () => void {
  return registerTableDomControls(
    editor,
    getExtensionDependencyFromEditor(editor, TableControlsPluginExtension)
      .output,
    options,
  );
}

/** Install the DOM Resize view for the editor's Resize Extension plan. */
export function mountTableResizeDom(
  editor: LexicalEditor,
  options: TableDomMountOptions,
): () => void {
  return registerTableDomResize(
    editor,
    getExtensionDependencyFromEditor(editor, TableResizePluginExtension).output,
    options,
  );
}
