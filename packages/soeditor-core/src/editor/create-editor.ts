import {
  buildEditorFromExtensions,
  defineExtension,
  type LexicalEditorWithDispose,
} from "@lexical/extension";

import type { CreateEditorOptions } from "../surface/types.js";
import { SoeditorExtension } from "./soeditor-extension.js";

/**
 * Convenience builder for the default Soeditor assembly.
 *
 * New application roots may use `buildEditorFromExtensions` directly. The
 * returned object is the real Lexical editor and retains Lexical's lifecycle
 * and command semantics without a parallel facade.
 */
export function createEditor(
  options: CreateEditorOptions = {},
): LexicalEditorWithDispose {
  const { extensions = [], ...initialEditorConfig } = options;
  const RootExtension = defineExtension({
    ...initialEditorConfig,
    name: "@soeditor/core/CreateEditorRoot",
    namespace: initialEditorConfig.namespace ?? "soeditor",
    dependencies: [SoeditorExtension, ...extensions],
  });

  return buildEditorFromExtensions(RootExtension);
}
