import { defineExtension } from "lexical";
import { RichTextExtension } from "@lexical/rich-text";
import {
  attachTextFormatToolbarActionRegistry,
  createTextFormatToolbarActionRegistry,
  detachTextFormatToolbarActionRegistry,
} from "./editing/toolbar-actions.js";

/** Install the standard format commands without coupling editing to UI mounting. */
export const TextFormatExtension = defineExtension({
  name: "@soeditor/text-format",
  dependencies: [RichTextExtension],
  build(editor) {
    const registry = createTextFormatToolbarActionRegistry();
    attachTextFormatToolbarActionRegistry(editor, registry);
    return registry;
  },
  register(editor, _config, state) {
    let release: () => void;
    try {
      release = state.getOutput().register(editor);
    } catch (error) {
      detachTextFormatToolbarActionRegistry(editor);
      throw error;
    }
    return () => {
      try {
        release();
      } finally {
        detachTextFormatToolbarActionRegistry(editor);
      }
    };
  },
});
