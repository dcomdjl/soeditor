import {
  $createNodeSelection,
  $createParagraphNode,
  $getNodeByKey,
  $copyNode,
  $isRootOrShadowRoot,
  $setSelection,
  $addUpdateTag,
  HISTORY_PUSH_TAG,
  createCommand,
  COMMAND_PRIORITY_EDITOR,
  mergeRegister,
  type LexicalEditor,
  type LexicalCommand,
  type LexicalNode,
} from "lexical";
import { isImageCaptionEnabled } from "./caption-capability.js";
import { $isImageNode, type ImageNode } from "../document/image-node.js";
import {
  $createImageFigureNode,
  $createImageCaptionNode,
  $isImageCaptionNode,
} from "../document/image-figure-node.js";
import {
  imageFigure,
  imageSelectionKey,
  imageAlignment,
  imagePhysicalAlignment,
} from "./selection-target.js";
import { isImageEditingAllowed } from "./editing-policy.js";
import {
  DEFAULT_IMAGE_WRAP_MARGIN,
  normalizeImageWrapMargin,
  type ImageAlignment,
  type ImageLayout,
} from "../model/image-definition.js";
import { snapshotExactDataRecord } from "../model/exact-data-record.js";

export type { ImageLayout };

export interface SetImageLayoutPayload {
  readonly nodeKey: string;
  readonly layout: ImageLayout;
  readonly alignment?: ImageAlignment;
  readonly wrapMargin?: number;
}

export interface SetImageAlignmentPayload {
  readonly nodeKey: string;
  readonly alignment: ImageAlignment;
}

export interface SetImageWrapMarginPayload {
  readonly nodeKey: string;
  readonly wrapMargin: number;
}

export const SET_IMAGE_LAYOUT_COMMAND: LexicalCommand<SetImageLayoutPayload> =
  createCommand("@soeditor/image/SET_LAYOUT");
export const SET_IMAGE_ALIGNMENT_COMMAND: LexicalCommand<SetImageAlignmentPayload> =
  createCommand("@soeditor/image/SET_ALIGNMENT");
export const SET_IMAGE_WRAP_MARGIN_COMMAND: LexicalCommand<SetImageWrapMarginPayload> =
  createCommand("@soeditor/image/SET_WRAP_MARGIN");
export const TOGGLE_IMAGE_CAPTION_COMMAND: LexicalCommand<{ nodeKey: string }> =
  createCommand("@soeditor/image/TOGGLE_CAPTION");
/** Explicit state mutation for property panels and semantic restoration. */
export const SET_IMAGE_CAPTION_VISIBILITY_COMMAND: LexicalCommand<{
  nodeKey: string;
  visible: boolean;
}> = createCommand("@soeditor/image/SET_CAPTION_VISIBILITY");

const layoutKeys = new Set(["nodeKey", "layout", "alignment", "wrapMargin"]);
const alignmentKeys = new Set(["nodeKey", "alignment"]);
const wrapMarginKeys = new Set(["nodeKey", "wrapMargin"]);
const captionKeys = new Set(["nodeKey"]);
const captionVisibilityKeys = new Set(["nodeKey", "visible"]);

function target(
  editor: LexicalEditor,
  payload: unknown,
  action: "layout" | "align" | "wrapMargin" | "caption",
): { node: ImageNode; values: Readonly<Record<string, unknown>> } | null {
  try {
    const values = snapshotExactDataRecord(
      payload,
      "Image layout action",
      action === "layout"
        ? layoutKeys
        : action === "align"
          ? alignmentKeys
          : action === "wrapMargin"
            ? wrapMarginKeys
            : captionKeys,
    );
    if (typeof values.nodeKey !== "string") return null;
    const node = $getNodeByKey(values.nodeKey);
    const policyAction = action === "wrapMargin" ? "layout" : action;
    return $isImageNode(node) &&
      node.isAttached() &&
      isImageEditingAllowed(editor, node, policyAction)
      ? { node, values }
      : null;
  } catch (e) {
    if (e instanceof TypeError || e instanceof RangeError) return null;
    throw e;
  }
}

function select(image: ImageNode): void {
  const selection = $createNodeSelection();
  selection.add(imageSelectionKey(image));
  $setSelection(selection);
}

export function registerImageLayoutCommands(editor: LexicalEditor): () => void {
  const setCaptionVisibility = (node: ImageNode, visible: boolean): boolean => {
    if (
      !isImageCaptionEnabled(editor) ||
      !isImageEditingAllowed(editor, node, "caption")
    )
      return false;
    let figure = imageFigure(node);
    if (figure === null) {
      if (!visible) return true;
      if (
        !editor.dispatchCommand(SET_IMAGE_LAYOUT_COMMAND, {
          nodeKey: node.getKey(),
          layout: "block",
        })
      )
        return false;
      figure = imageFigure(node);
    }
    if (figure === null) return false;
    let caption = figure.getChildren().find($isImageCaptionNode);
    if (visible && caption === undefined) {
      caption = $createImageCaptionNode();
      figure.append(caption);
    }
    figure.setCaptionVisible(visible);
    if (visible) caption!.selectStart();
    else select(node);
    $addUpdateTag(HISTORY_PUSH_TAG);
    return true;
  };
  return mergeRegister(
    editor.registerCommand(
      SET_IMAGE_CAPTION_VISIBILITY_COMMAND,
      (input) => {
        try {
          const payload = snapshotExactDataRecord(
            input,
            "Image caption visibility",
            captionVisibilityKeys,
          );
          if (
            typeof payload.nodeKey !== "string" ||
            typeof payload.visible !== "boolean"
          )
            return false;
          const node = $getNodeByKey(payload.nodeKey);
          return (
            $isImageNode(node) &&
            node.isAttached() &&
            setCaptionVisibility(node, payload.visible)
          );
        } catch (error) {
          if (error instanceof TypeError || error instanceof RangeError)
            return false;
          throw error;
        }
      },
      COMMAND_PRIORITY_EDITOR,
    ),
    editor.registerCommand(
      SET_IMAGE_LAYOUT_COMMAND,
      (payload) => {
        const t = target(editor, payload, "layout");
        const requestedLayout = t?.values.layout;
        if (
          t === null ||
          (requestedLayout !== "inline" &&
            requestedLayout !== "block" &&
            requestedLayout !== "wrap-text")
        )
          return false;
        const requestedAlignment = t.values.alignment;
        if (
          requestedAlignment !== undefined &&
          requestedAlignment !== "start" &&
          requestedAlignment !== "center" &&
          requestedAlignment !== "end"
        )
          return false;
        let requestedWrapMargin: number | undefined;
        if (t.values.wrapMargin !== undefined) {
          try {
            requestedWrapMargin = normalizeImageWrapMargin(t.values.wrapMargin);
          } catch (error) {
            if (error instanceof TypeError || error instanceof RangeError)
              return false;
            throw error;
          }
        }
        const { node } = t;
        const figure = imageFigure(node);
        if (requestedLayout === "block" || requestedLayout === "wrap-text") {
          const targetAlignment: ImageAlignment =
            requestedAlignment !== undefined
              ? requestedLayout === "wrap-text" &&
                requestedAlignment === "center"
                ? "start"
                : requestedAlignment
              : requestedLayout === "wrap-text"
                ? imageAlignment(node) === "end"
                  ? "end"
                  : "start"
                : imageAlignment(node);
          if (figure !== null) {
            figure.setPlacement(requestedLayout);
            figure.setAlignment(targetAlignment);
            if (requestedWrapMargin !== undefined) {
              figure.setWrapMargin(requestedWrapMargin);
            }
            $addUpdateTag(HISTORY_PUSH_TAG);
            select(node);
            return true;
          }
          const parent = node.getParentOrThrow();
          // A containing product owns its own field layout; don't split an inline field shell.
          if (
            parent.isInline() ||
            $isImageCaptionNode(parent) ||
            parent.isParentRequired() ||
            $isRootOrShadowRoot(parent) ||
            parent.getParent() === null
          )
            return false;
          const next = $createImageFigureNode(
            targetAlignment,
            requestedLayout,
            requestedWrapMargin ?? DEFAULT_IMAGE_WRAP_MARGIN,
          );
          const children = parent.getChildren();
          const index = children.indexOf(node);
          const after: LexicalNode[] = children.slice(index + 1);
          parent.insertAfter(next);
          next.append(node);
          if (after.length) {
            const following = $copyNode(parent);
            following.clear().append(...after);
            next.insertAfter(following);
          }
          if (parent.getChildrenSize() === 0) parent.remove();
        } else {
          if (figure === null) return true;
          const paragraph = $createParagraphNode()
            .setFormat(imagePhysicalAlignment(node, figure.getAlignment()))
            .append(node);
          const caption = figure.getChildren().find($isImageCaptionNode);
          figure.replace(paragraph);
          // Preserve caption text when moving the image into a paragraph.
          if (caption !== undefined && caption.getTextContentSize() > 0)
            paragraph.insertAfter(
              $createParagraphNode().append(...caption.getChildren()),
            );
        }
        $addUpdateTag(HISTORY_PUSH_TAG);
        select(node);
        return true;
      },
      COMMAND_PRIORITY_EDITOR,
    ),
    editor.registerCommand(
      SET_IMAGE_ALIGNMENT_COMMAND,
      (payload) => {
        const t = target(editor, payload, "align");
        const alignment = t?.values.alignment;
        if (
          t === null ||
          (alignment !== "start" &&
            alignment !== "center" &&
            alignment !== "end")
        )
          return false;
        const figure = imageFigure(t.node);
        if (figure !== null) {
          if (figure.getPlacement() === "wrap-text" && alignment === "center") {
            figure.setPlacement("block");
          }
          figure.setAlignment(alignment);
        } else {
          let block = t.node.getParent();
          while (block !== null && block.isInline()) block = block.getParent();
          if (block === null) return false;
          block.setFormat(imagePhysicalAlignment(t.node, alignment));
        }
        $addUpdateTag(HISTORY_PUSH_TAG);
        return true;
      },
      COMMAND_PRIORITY_EDITOR,
    ),
    editor.registerCommand(
      SET_IMAGE_WRAP_MARGIN_COMMAND,
      (payload) => {
        const t = target(editor, payload, "wrapMargin");
        if (t === null) return false;
        const figure = imageFigure(t.node);
        if (figure === null) return false;
        let wrapMargin: number;
        try {
          wrapMargin = normalizeImageWrapMargin(t.values.wrapMargin);
        } catch (error) {
          if (error instanceof TypeError || error instanceof RangeError)
            return false;
          throw error;
        }
        figure.setWrapMargin(wrapMargin);
        $addUpdateTag(HISTORY_PUSH_TAG);
        return true;
      },
      COMMAND_PRIORITY_EDITOR,
    ),
    editor.registerCommand(
      TOGGLE_IMAGE_CAPTION_COMMAND,
      (payload) => {
        if (!isImageCaptionEnabled(editor)) return false;
        const t = target(editor, payload, "caption");
        if (t === null) return false;
        const figure = imageFigure(t.node);
        const caption = figure?.getChildren().find($isImageCaptionNode);
        return setCaptionVisibility(
          t.node,
          !caption || !figure!.isCaptionVisible(),
        );
      },
      COMMAND_PRIORITY_EDITOR,
    ),
  );
}
