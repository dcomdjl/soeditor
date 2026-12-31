import { defineExtension, safeCast } from "lexical";
import { ImageExtension } from "../../extension.js";
import { registerImageCaptionCapability } from "../../editing/caption-capability.js";
export const ImageCaptionPluginExtension = defineExtension({
  name: "@soeditor/image/Caption",
  dependencies: [ImageExtension],
  config: safeCast<{ enabled: boolean }>({ enabled: true }),
  register(editor, config) {
    if (typeof config.enabled !== "boolean")
      throw new TypeError("Image caption enabled must be boolean");
    return config.enabled ? registerImageCaptionCapability(editor) : () => {};
  },
});
