import {
  $getNodeByKey,
  COMMAND_PRIORITY_LOW,
  defineExtension,
  mergeRegister,
  safeCast,
  type LexicalExtension,
} from "lexical";
import { CANVAS_ATOM_RESIZE_ACTIVITY_COMMAND } from "@soeditor/surface-canvas/extension";
import { ImageExtension } from "../../extension.js";
import { $isImageNode } from "../../document/image-node.js";
import { registerImageDOMInteraction } from "../../interaction/dom-interaction.js";
import {
  getImageResizeSnapshot,
  publishImageResize,
  registerImageResizeCapability,
} from "../../interaction/resize-state.js";

import { createImageRenderPlan } from "../../presentation/render-plan.js";

export interface ImageResizePluginConfig {
  readonly overlayRoot?: (root: HTMLElement) => HTMLElement | null;
  readonly enabled: boolean;
}

export const ImageResizePluginExtension: LexicalExtension<
  ImageResizePluginConfig,
  "@soeditor/image/Resize",
  Readonly<ImageResizePluginConfig>,
  undefined
> = defineExtension({
  name: "@soeditor/image/Resize",
  config: safeCast<ImageResizePluginConfig>({ enabled: true }),
  dependencies: [ImageExtension],
  build(_editor, config): Readonly<ImageResizePluginConfig> {
    if (typeof config.enabled !== "boolean")
      throw new TypeError("Image resize enabled must be boolean");
    if (
      config.overlayRoot !== undefined &&
      typeof config.overlayRoot !== "function"
    )
      throw new TypeError("Image resize overlayRoot must be a function");
    return Object.freeze({
      enabled: config.enabled,
      ...(config.overlayRoot === undefined
        ? {}
        : { overlayRoot: config.overlayRoot }),
    });
  },
  register(editor, config, state) {
    if (!config.enabled) return () => {};
    const policy = state.getDependency(ImageExtension).output;
    const cleanups: (() => void)[] = [];
    try {
      cleanups.push(registerImageResizeCapability(editor));
      cleanups.push(
        registerImageDOMInteraction(editor, policy, {
          ...(config.overlayRoot === undefined
            ? {}
            : { overlayRoot: config.overlayRoot }),
          visual: createImageRenderPlan(policy.visualTheme).resize,
        }),
      );
      cleanups.push(
        editor.registerCommand(
          CANVAS_ATOM_RESIZE_ACTIVITY_COMMAND,
          ({ targetKey, active }) => {
            if (
              !active &&
              getImageResizeSnapshot(editor).activeTargetKey === targetKey
            )
              publishImageResize(editor, null);
            else if (active && $isImageNode($getNodeByKey(targetKey)))
              publishImageResize(editor, targetKey);
            return false;
          },
          COMMAND_PRIORITY_LOW,
        ),
      );
      return mergeRegister(...cleanups);
    } catch (error) {
      const errors = [error];
      for (const cleanup of cleanups.reverse()) {
        try {
          cleanup();
        } catch (cleanupError) {
          errors.push(cleanupError);
        }
      }
      if (errors.length > 1)
        throw new AggregateError(
          errors,
          "Image resize registration rollback failed",
        );
      throw error;
    }
  },
});
