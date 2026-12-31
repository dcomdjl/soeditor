import { CoreImportExtension, DOMImportExtension } from "@lexical/html";
import {
  $getNodeByKey,
  $isTextNode,
  $isLineBreakNode,
  $isElementNode,
  $createTextNode,
  configExtension,
  declarePeerDependency,
  defineExtension,
  mergeRegister,
  safeCast,
} from "lexical";

import { registerEditorRootCssVariables } from "@soeditor/core/surface";
import { registerDomInlineCaretPolicy } from "@soeditor/surface-dom/extension";
import { CanvasSurfaceExtension } from "@soeditor/surface-canvas/extension";

import {
  createImageFigureAdapter,
  createImageCaptionAdapter,
} from "./canvas/image-figure-adapter.js";
import { createImageCanvasNodeAdapter } from "./canvas/image-canvas-node-adapter.js";
import { ImageImportRules } from "./document/image-import-rules.js";
import { $isImageNode, ImageNode } from "./document/image-node.js";
import { IMAGE_INLINE_CARET_POLICY_ID } from "./document/image-dom.js";
import {
  ImageFigureNode,
  ImageCaptionNode,
  $isImageFigureNode,
  $isImageCaptionNode,
} from "./document/image-figure-node.js";
import { imageForNode } from "./editing/selection-target.js";
import { registerImageLayoutCommands } from "./editing/layout.js";
import { registerImageCommands } from "./editing/commands.js";
import {
  isImageEditingAllowed,
  isImageInteractionAllowed,
} from "./editing/editing-policy.js";
import { registerImageSelectionPresentation } from "./presentation/selection.js";
import { isImageResizeEnabled } from "./interaction/resize-state.js";
import { snapshotExactDataRecord } from "./model/exact-data-record.js";
import {
  normalizeImageDimensionPolicy,
  type ImageDimensionPolicy,
} from "./model/image-dimension-policy.js";
import {
  createImageRenderPlan,
  imageRenderPlanToDomCssVariables,
} from "./presentation/render-plan.js";
import {
  DEFAULT_IMAGE_VISUAL_THEME,
  normalizeImageVisualTheme,
  type ImageVisualTheme,
  type ImageVisualThemeInput,
} from "./presentation/visual-theme.js";

export interface ImageConfig extends ImageDimensionPolicy {
  readonly visualTheme: ImageVisualTheme;
}

export interface ImageConfigInput {
  readonly minimumWidth?: number;
  readonly minimumHeight?: number;
  readonly maximumWidth?: number;
  readonly maximumHeight?: number;
  readonly visualTheme?: ImageVisualThemeInput;
}

export const DEFAULT_IMAGE_CONFIG: Readonly<ImageConfig> = Object.freeze({
  minimumWidth: 24,
  minimumHeight: 24,
  maximumWidth: 4_096,
  maximumHeight: 4_096,
  visualTheme: DEFAULT_IMAGE_VISUAL_THEME,
});

const IMAGE_CONFIG_PROPERTIES = Object.freeze([
  "minimumWidth",
  "minimumHeight",
  "maximumWidth",
  "maximumHeight",
  "visualTheme",
] as const satisfies readonly (keyof ImageConfig)[]);
const IMAGE_CONFIG_PROPERTY_SET = new Set<string>(IMAGE_CONFIG_PROPERTIES);

export const ImageExtension = defineExtension({
  name: "@soeditor/image",
  config: safeCast<ImageConfigInput>(DEFAULT_IMAGE_CONFIG),
  dependencies: [
    CoreImportExtension,
    configExtension(DOMImportExtension, { rules: ImageImportRules }),
  ],
  nodes: [ImageNode, ImageFigureNode, ImageCaptionNode],
  peerDependencies: [
    declarePeerDependency<typeof CanvasSurfaceExtension>(
      CanvasSurfaceExtension.name,
    ),
  ],
  build(_editor, config) {
    return normalizeImageConfig(config);
  },
  register(editor, _config, state) {
    const canvas = state.getPeer<typeof CanvasSurfaceExtension>(
      CanvasSurfaceExtension.name,
    );
    const resizeEnabled = () => isImageResizeEnabled(editor);
    const normalized = state.getOutput();
    const renderPlan = createImageRenderPlan(normalized.visualTheme);
    const dimensionPolicy = Object.freeze({
      minimumWidth: normalized.minimumWidth,
      minimumHeight: normalized.minimumHeight,
      maximumWidth: normalized.maximumWidth,
      maximumHeight: normalized.maximumHeight,
    });
    const cleanups: Array<() => void> = [];
    try {
      cleanups.push(
        registerEditorRootCssVariables(
          editor,
          imageRenderPlanToDomCssVariables(renderPlan),
        ),
      );
      cleanups.push(registerImageCommands(editor, dimensionPolicy));
      cleanups.push(registerImageLayoutCommands(editor));
      cleanups.push(
        editor.registerNodeTransform(ImageNode, (image) => {
          const parent = image.getParent();
          for (
            let ancestor = parent;
            ancestor !== null;
            ancestor = ancestor.getParent()
          )
            if ($isImageCaptionNode(ancestor))
              throw new TypeError(
                "Image caption only accepts inline text content",
              );
          if ($isImageFigureNode(parent)) parent.markDirty();
        }),
      );
      cleanups.push(
        editor.registerNodeTransform(ImageCaptionNode, (caption) => {
          if (caption.getChildrenSize() === 0)
            caption.append($createTextNode("").toggleUnmergeable());
          if (
            !$isImageFigureNode(caption.getParent()) ||
            caption
              .getChildren()
              .some(
                (child) =>
                  !$isTextNode(child) &&
                  !$isLineBreakNode(child) &&
                  !($isElementNode(child) && child.isInline()),
              )
          )
            throw new TypeError(
              "Image caption requires a figure and inline text content",
            );
        }),
      );
      cleanups.push(
        editor.registerNodeTransform(ImageFigureNode, (figure) => {
          const children = figure.getChildren();
          if (
            children.length < 1 ||
            children.length > 2 ||
            !$isImageNode(children[0]) ||
            (children.length === 2 && !$isImageCaptionNode(children[1]))
          )
            throw new TypeError(
              "Figure requires one image and an optional caption",
            );
        }),
      );
      cleanups.push(
        registerDomInlineCaretPolicy(editor, {
          id: IMAGE_INLINE_CARET_POLICY_ID,
          resolveOwnerAccess(_editor, target, element) {
            const owner = $getNodeByKey(target.nodeKey);
            const node = imageForNode(owner);
            if (
              node === null ||
              !node.isAttached() ||
              target.instanceId !== target.nodeKey
            )
              return { status: "inactive" };
            if (
              $isImageFigureNode(owner) &&
              editor.getElementByKey(owner.getKey()) === element
            )
              return {
                status: "active",
                content: isImageInteractionAllowed(editor, node)
                  ? "control"
                  : "readonly",
                ownerSelection: "whole",
                nodeSelection: "whole",
              };
            return editor.getElementByKey(node.getKey()) === element
              ? {
                  status: "active",
                  content: isImageInteractionAllowed(editor, node)
                    ? "control"
                    : "readonly",
                  ownerSelection: "whole",
                }
              : { status: "inactive" };
          },
        }),
      );
      cleanups.push(
        registerDomInlineCaretPolicy(editor, {
          id: "@soeditor/image/caption-owner",
          resolveOwnerAccess(_editor, target, element) {
            const caption = $getNodeByKey(target.nodeKey);
            const figure = caption?.getParent();
            if (
              !$isImageCaptionNode(caption) ||
              !$isImageFigureNode(figure) ||
              target.instanceId !== caption.getKey() ||
              editor.getElementByKey(caption.getKey()) !== element ||
              !figure.isCaptionVisible()
            )
              return { status: "inactive" };
            const image = figure.getImage();
            if (image === null) return { status: "inactive" };
            return {
              status: "active",
              content: isImageEditingAllowed(editor, image, "caption")
                ? "editable"
                : "readonly",
              pointerSelection: "content-nearest",
              textInput: "controlled",
              contentNavigation: "text",
              compositionScope: "owner",
            };
          },
        }),
      );
      const selection = registerImageSelectionPresentation(
        editor,
        renderPlan,
        dimensionPolicy,
        resizeEnabled,
      );
      cleanups.push(selection.dispose);
      if (canvas !== undefined) {
        cleanups.push(
          canvas.output.registerNodeAdapter(
            createImageFigureAdapter(renderPlan, (figure) => {
              const image = figure.getImage();
              return (
                image !== null &&
                (isImageInteractionAllowed(editor, image) ||
                  isImageEditingAllowed(editor, image, "caption"))
              );
            }),
          ),
        );
        cleanups.push(
          canvas.output.registerNodeAdapter(
            createImageCaptionAdapter(renderPlan, (caption) => {
              const figure = caption.getParent();
              const image = $isImageFigureNode(figure)
                ? figure.getImage()
                : null;
              return (
                image !== null &&
                isImageEditingAllowed(editor, image, "caption")
              );
            }),
          ),
        );
        cleanups.push(
          canvas.output.registerNodeAdapter(
            createImageCanvasNodeAdapter(
              dimensionPolicy,
              renderPlan,
              (node) => isImageInteractionAllowed(editor, node),
              resizeEnabled,
              selection.source,
              (node) => isImageEditingAllowed(editor, node, "resize"),
            ),
          ),
        );
      }
      return mergeRegister(...cleanups);
    } catch (error) {
      const failures: unknown[] = [error];
      for (const cleanup of cleanups.reverse()) {
        try {
          cleanup();
        } catch (cleanupError) {
          failures.push(cleanupError);
        }
      }
      if (failures.length > 1) {
        throw new AggregateError(
          failures,
          "Image extension registration rollback failed",
        );
      }
      throw error;
    }
  },
});

function normalizeImageConfig(config: ImageConfigInput): Readonly<ImageConfig> {
  const label = "@soeditor/image config";
  const snapshot = snapshotExactDataRecord(
    config,
    label,
    IMAGE_CONFIG_PROPERTY_SET,
  );
  const value = <K extends keyof ImageConfig>(name: K): unknown => {
    const raw = snapshot[name];
    return raw === undefined ? DEFAULT_IMAGE_CONFIG[name] : raw;
  };
  const policy = normalizeImageDimensionPolicy({
    minimumWidth: value("minimumWidth") as number,
    minimumHeight: value("minimumHeight") as number,
    maximumWidth: value("maximumWidth") as number,
    maximumHeight: value("maximumHeight") as number,
  });
  const visualTheme = normalizeImageVisualTheme(
    (snapshot.visualTheme ??
      DEFAULT_IMAGE_VISUAL_THEME) as ImageVisualThemeInput,
  );
  return Object.freeze({ ...policy, visualTheme });
}
