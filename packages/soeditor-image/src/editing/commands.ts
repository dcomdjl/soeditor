import {
  $createNodeSelection,
  $addUpdateTag,
  HISTORY_PUSH_TAG,
  $getNodeByKey,
  $getSelection,
  $isEventFromEmbeddedInput,
  $insertNodes,
  $isRangeSelection,
  $isNodeSelection,
  $isElementNode,
  $setSelection,
  COMMAND_PRIORITY_EDITOR,
  COMMAND_PRIORITY_NORMAL,
  KEY_BACKSPACE_COMMAND,
  KEY_DELETE_COMMAND,
  DELETE_CHARACTER_COMMAND,
  DELETE_WORD_COMMAND,
  DELETE_LINE_COMMAND,
  REMOVE_TEXT_COMMAND,
  FORMAT_TEXT_COMMAND,
  SET_TEXT_FORMAT_COMMAND,
  FORMAT_ELEMENT_COMMAND,
  CONTROLLED_TEXT_INSERTION_COMMAND,
  INSERT_PARAGRAPH_COMMAND,
  INSERT_LINE_BREAK_COMMAND,
  CUT_COMMAND,
  PASTE_COMMAND,
  createCommand,
  mergeRegister,
  SELECTION_CHANGE_COMMAND,
  type LexicalCommand,
  type CommandListener,
  type CommandListenerPriority,
  type LexicalEditor,
  type NodeKey,
} from "lexical";

import { $createImageNode, $isImageNode } from "../document/image-node.js";
import {
  $selectedImage,
  imageFigure,
  imageSelectionKey,
  imageForNode,
} from "./selection-target.js";
import {
  $createImageFigureNode,
  $isImageCaptionNode,
} from "../document/image-figure-node.js";
import { isImageEditingAllowed } from "./editing-policy.js";
import { snapshotExactDataRecord } from "../model/exact-data-record.js";
import {
  dimensionsSatisfyImagePolicy,
  imageAspectRatioBounds,
  normalizeImageDimensionPolicy,
  type ImageDimensionPolicy,
} from "../model/image-dimension-policy.js";
import {
  DEFAULT_IMAGE_WRAP_MARGIN,
  imagePropertiesEqual,
  normalizeImageWrapMargin,
  type ImageAlignment,
  type ImageLayout,
  type ImageProperties,
  mergeImageProperties,
  normalizeImageProperties,
  type ImageNodeInput,
  type ImageNodePatch,
} from "../model/image-definition.js";

export type InsertImagePayload = ImageNodeInput & {
  readonly layout?: ImageLayout;
  readonly alignment?: ImageAlignment;
  readonly wrapMargin?: number;
};

export interface ResetImageSizePayload {
  readonly nodeKey: NodeKey;
}

export interface UpdateImagePayload {
  readonly nodeKey: NodeKey;
  readonly patch: ImageNodePatch;
  /** Optional stale-write guard for asynchronous source replacement UI. */
  readonly expectedSrc?: string;
  /** Reject a form save if the target changed after the form was opened. */
  readonly expectedProperties?: ImageProperties;
}

export interface RemoveImagePayload {
  readonly nodeKey: NodeKey;
  readonly expectedProperties?: ImageProperties;
}

export const REMOVE_IMAGE_COMMAND: LexicalCommand<RemoveImagePayload> =
  createCommand<RemoveImagePayload>("@soeditor/image/REMOVE_IMAGE_COMMAND");

const dimensionPolicies = new WeakMap<LexicalEditor, ImageDimensionPolicy>();

/** Current command policy, shared with property form validation. */
export function getImageCommandDimensionPolicy(
  editor: LexicalEditor,
): ImageDimensionPolicy | undefined {
  return dimensionPolicies.get(editor);
}

/** Surface-neutral durable resize command payload. */
export interface ResizeImagePayload {
  readonly guard?: string;
  readonly targetKey: NodeKey;
  readonly initialWidth: number;
  readonly initialHeight: number;
  readonly width: number;
  readonly height: number;
}

export const INSERT_IMAGE_COMMAND: LexicalCommand<InsertImagePayload> =
  createCommand<InsertImagePayload>("@soeditor/image/INSERT_IMAGE_COMMAND");

export const UPDATE_IMAGE_COMMAND: LexicalCommand<UpdateImagePayload> =
  createCommand<UpdateImagePayload>("@soeditor/image/UPDATE_IMAGE_COMMAND");

export const RESIZE_IMAGE_COMMAND: LexicalCommand<ResizeImagePayload> =
  createCommand<ResizeImagePayload>("@soeditor/image/RESIZE_IMAGE_COMMAND");

export const RESET_IMAGE_SIZE_COMMAND: LexicalCommand<ResetImageSizePayload> =
  createCommand<ResetImageSizePayload>(
    "@soeditor/image/RESET_IMAGE_SIZE_COMMAND",
  );

const UPDATE_PAYLOAD_PROPERTY_SET: ReadonlySet<string> = new Set([
  "nodeKey",
  "patch",
  "expectedSrc",
  "expectedProperties",
]);
const REMOVE_PAYLOAD_PROPERTY_SET: ReadonlySet<string> = new Set([
  "nodeKey",
  "expectedProperties",
]);
const RESET_SIZE_PAYLOAD_PROPERTY_SET: ReadonlySet<string> = new Set([
  "nodeKey",
]);
const RESIZE_PAYLOAD_PROPERTY_SET: ReadonlySet<string> = new Set([
  "targetKey",
  "guard",
  "initialWidth",
  "initialHeight",
  "width",
  "height",
]);

export function registerImageCommands(
  editor: LexicalEditor,
  inputPolicy: ImageDimensionPolicy,
): () => void {
  const policy = normalizeImageDimensionPolicy(inputPolicy);
  dimensionPolicies.set(editor, policy);
  const denyCaptionMutation = (): boolean => {
    const selection = $getSelection();
    if (!$isRangeSelection(selection)) return false;
    for (const source of [
      selection.anchor.getNode(),
      selection.focus.getNode(),
      ...selection.getNodes(),
    ]) {
      for (
        let node: import("lexical").LexicalNode | null = source;
        node !== null;
        node = node.getParent()
      ) {
        if (!$isImageCaptionNode(node)) continue;
        const image = imageForNode(node.getParent());
        if (image !== null && !isImageEditingAllowed(editor, image, "caption"))
          return true;
        break;
      }
    }
    return false;
  };
  const denyCaptionEvent = (event?: Event | null): boolean => {
    if ($isEventFromEmbeddedInput(event ?? null) || !denyCaptionMutation())
      return false;
    event?.preventDefault();
    return true;
  };
  const protectCaptionBoundary = (
    backward: boolean,
    event?: KeyboardEvent | null,
  ): boolean => {
    const selection = $getSelection();
    if (!$isRangeSelection(selection) || !selection.isCollapsed()) return false;
    const point = selection.anchor;
    let node = point.getNode();
    if (
      point.offset !==
      (backward
        ? 0
        : point.type === "text"
          ? node.getTextContentSize()
          : $isElementNode(node)
            ? node.getChildrenSize()
            : -1)
    )
      return false;
    while (!$isImageCaptionNode(node)) {
      if (
        (backward ? node.getPreviousSibling() : node.getNextSibling()) !== null
      )
        return false;
      const parent = node.getParent();
      if (parent === null) return false;
      node = parent;
    }
    event?.preventDefault();
    return true;
  };
  const removeSelectedImage = (event?: KeyboardEvent | null): boolean => {
    const selection = $getSelection();
    if (!$isNodeSelection(selection)) return false;
    const image = $selectedImage();
    if (image === null) return false;
    event?.preventDefault();
    // Consume denied deletion too, so lower-priority generic handlers cannot
    // remove an image whose containing product has made it readonly.
    editor.dispatchCommand(REMOVE_IMAGE_COMMAND, {
      nodeKey: image.getKey(),
    });
    return true;
  };
  const releasePolicy = () => {
    if (dimensionPolicies.get(editor) === policy)
      dimensionPolicies.delete(editor);
  };
  const cleanups: (() => void)[] = [releasePolicy];
  const register = <T>(
    command: LexicalCommand<T>,
    listener: CommandListener<T>,
    priority: CommandListenerPriority,
  ): (() => void) => {
    const cleanup = editor.registerCommand(command, listener, priority);
    cleanups.push(cleanup);
    return cleanup;
  };
  try {
    return mergeRegister(
      register(
        SELECTION_CHANGE_COMMAND,
        () => {
          const selection = $getSelection();
          const image = $selectedImage();
          if (
            $isNodeSelection(selection) &&
            image !== null &&
            imageFigure(image) !== null &&
            !selection.has(imageSelectionKey(image))
          ) {
            const next = $createNodeSelection();
            next.add(imageSelectionKey(image));
            $setSelection(next);
          }
          return false;
        },
        COMMAND_PRIORITY_NORMAL,
      ),
      register(
        KEY_BACKSPACE_COMMAND,
        (event) =>
          denyCaptionEvent(event) ||
          protectCaptionBoundary(true, event) ||
          removeSelectedImage(event),
        COMMAND_PRIORITY_NORMAL,
      ),
      register(
        KEY_DELETE_COMMAND,
        (event) =>
          denyCaptionEvent(event) ||
          protectCaptionBoundary(false, event) ||
          removeSelectedImage(event),
        COMMAND_PRIORITY_NORMAL,
      ),
      register(
        DELETE_CHARACTER_COMMAND,
        (backward) =>
          denyCaptionMutation() ||
          protectCaptionBoundary(backward) ||
          removeSelectedImage(),
        COMMAND_PRIORITY_NORMAL,
      ),
      register(
        DELETE_WORD_COMMAND,
        (backward) =>
          denyCaptionMutation() ||
          protectCaptionBoundary(backward) ||
          removeSelectedImage(),
        COMMAND_PRIORITY_NORMAL,
      ),
      register(
        DELETE_LINE_COMMAND,
        (backward) =>
          denyCaptionMutation() ||
          protectCaptionBoundary(backward) ||
          removeSelectedImage(),
        COMMAND_PRIORITY_NORMAL,
      ),
      register(
        REMOVE_TEXT_COMMAND,
        () => denyCaptionMutation() || removeSelectedImage(),
        COMMAND_PRIORITY_NORMAL,
      ),
      releasePolicy,
      register(
        FORMAT_TEXT_COMMAND,
        denyCaptionMutation,
        COMMAND_PRIORITY_NORMAL,
      ),
      register(
        SET_TEXT_FORMAT_COMMAND,
        denyCaptionMutation,
        COMMAND_PRIORITY_NORMAL,
      ),
      register(
        FORMAT_ELEMENT_COMMAND,
        denyCaptionMutation,
        COMMAND_PRIORITY_NORMAL,
      ),
      register(
        CONTROLLED_TEXT_INSERTION_COMMAND,
        denyCaptionMutation,
        COMMAND_PRIORITY_NORMAL,
      ),
      register(
        INSERT_PARAGRAPH_COMMAND,
        denyCaptionMutation,
        COMMAND_PRIORITY_NORMAL,
      ),
      register(
        INSERT_LINE_BREAK_COMMAND,
        denyCaptionMutation,
        COMMAND_PRIORITY_NORMAL,
      ),
      register(CUT_COMMAND, denyCaptionEvent, COMMAND_PRIORITY_NORMAL),
      register(PASTE_COMMAND, denyCaptionEvent, COMMAND_PRIORITY_NORMAL),
      register(
        REMOVE_IMAGE_COMMAND,
        (payload) => {
          if (!editor.isEditable()) return false;
          const snapshot = snapshotCommandPayload(
            payload,
            "@soeditor/image remove payload",
            REMOVE_PAYLOAD_PROPERTY_SET,
          );
          if (
            snapshot === null ||
            typeof snapshot.nodeKey !== "string" ||
            snapshot.nodeKey.length === 0
          )
            return false;
          const node = $getNodeByKey(snapshot.nodeKey);
          if (
            !$isImageNode(node) ||
            !node.isAttached() ||
            !isImageEditingAllowed(editor, node, "delete") ||
            !matchesExpectedProperties(
              node.getProperties(),
              snapshot.expectedProperties,
            )
          )
            return false;
          $addUpdateTag(HISTORY_PUSH_TAG);
          const owner = imageFigure(node) ?? node;
          owner.selectNext();
          owner.remove();
          return true;
        },
        COMMAND_PRIORITY_EDITOR,
      ),
      register(
        INSERT_IMAGE_COMMAND,
        (payload) => {
          const range = $getSelection();
          if (!editor.isEditable() || !$isRangeSelection(range)) {
            return false;
          }
          for (
            let ancestor = range.anchor.getNode();
            ancestor !== null;
            ancestor = ancestor.getParent()!
          )
            if ($isImageCaptionNode(ancestor)) return false;
          let definition;
          let layout: ImageLayout | undefined;
          let alignment: ImageAlignment | undefined;
          let wrapMargin: number | undefined;
          try {
            const snapshot = snapshotExactDataRecord(
              payload,
              "Image insertion",
              new Set([
                "src",
                "alt",
                "title",
                "naturalWidth",
                "naturalHeight",
                "width",
                "height",
                "widthUnit",
                "fit",
                "preserveAspectRatio",
                "borderColor",
                "borderWidth",
                "borderRadius",
                "layout",
                "alignment",
                "wrapMargin",
              ]),
            );
            const {
              layout: requestedLayout,
              alignment: requestedAlignment,
              wrapMargin: requestedWrapMargin,
              ...properties
            } = snapshot;
            if (
              requestedLayout !== undefined &&
              requestedLayout !== "inline" &&
              requestedLayout !== "block" &&
              requestedLayout !== "wrap-text"
            )
              return false;
            if (
              requestedAlignment !== undefined &&
              requestedAlignment !== "start" &&
              requestedAlignment !== "center" &&
              requestedAlignment !== "end"
            )
              return false;
            layout = requestedLayout;
            alignment = requestedAlignment;
            wrapMargin =
              requestedWrapMargin === undefined
                ? undefined
                : normalizeImageWrapMargin(requestedWrapMargin);
            definition = normalizeImageProperties(
              properties as unknown as ImageNodeInput,
            );
          } catch (error) {
            if (error instanceof TypeError || error instanceof RangeError) {
              return false;
            }
            throw error;
          }
          if (
            definition.widthUnit === "px" &&
            !dimensionsSatisfyImagePolicy(definition, policy)
          ) {
            return false;
          }
          const node = $createImageNode(definition);
          if (!isImageEditingAllowed(editor, node, "insert")) return false;
          $addUpdateTag(HISTORY_PUSH_TAG);
          const inserted =
            layout === "block" || layout === "wrap-text"
              ? $createImageFigureNode(
                  alignment ?? (layout === "wrap-text" ? "start" : "center"),
                  layout,
                  wrapMargin ?? DEFAULT_IMAGE_WRAP_MARGIN,
                ).append(node)
              : node;
          $insertNodes([inserted]);
          const selection = $createNodeSelection();
          selection.add(imageSelectionKey(node));
          $setSelection(selection);
          return true;
        },
        COMMAND_PRIORITY_EDITOR,
      ),
      register(
        UPDATE_IMAGE_COMMAND,
        (payload) => {
          if (!editor.isEditable()) {
            return false;
          }
          const snapshot = snapshotUpdatePayload(payload);
          if (snapshot === null) {
            return false;
          }
          const node = $getNodeByKey(snapshot.nodeKey);
          if (
            !$isImageNode(node) ||
            !node.isAttached() ||
            !isImageEditingAllowed(editor, node) ||
            (snapshot.expectedSrc !== undefined &&
              node.getSrc() !== snapshot.expectedSrc)
          ) {
            return false;
          }
          const current = node.getProperties();
          if (!matchesExpectedProperties(current, snapshot.expectedProperties))
            return false;
          let definition;
          try {
            definition = mergeImageProperties(current, snapshot.patch);
          } catch (error) {
            if (error instanceof TypeError || error instanceof RangeError) {
              return false;
            }
            throw error;
          }
          if (
            definition.src !== current.src &&
            !isImageEditingAllowed(editor, node, "replace-source")
          )
            return false;
          if (
            (definition.width !== current.width ||
              definition.height !== current.height ||
              definition.widthUnit !== current.widthUnit) &&
            definition.widthUnit === "px" &&
            !dimensionsSatisfyImagePolicy(definition, policy)
          ) {
            return false;
          }
          $addUpdateTag(HISTORY_PUSH_TAG);
          node.setProperties(definition);
          return true;
        },
        COMMAND_PRIORITY_EDITOR,
      ),
      register(
        RESIZE_IMAGE_COMMAND,
        (payload) => {
          if (!editor.isEditable()) {
            return false;
          }
          const snapshot = snapshotResizePayload(payload);
          if (snapshot === null) {
            return false;
          }
          const node = $getNodeByKey(snapshot.targetKey);
          if (
            !$isImageNode(node) ||
            !node.isAttached() ||
            !isImageEditingAllowed(editor, node, "resize") ||
            (snapshot.guard !== undefined
              ? snapshot.guard !== JSON.stringify(node.getProperties())
              : node.getProperties().widthUnit !== "px" ||
                node.getWidth() !== snapshot.initialWidth ||
                node.getHeight() !== snapshot.initialHeight) ||
            !dimensionsSatisfyImagePolicy(snapshot, policy)
          ) {
            return false;
          }
          let properties;
          try {
            properties = mergeImageProperties(node.getProperties(), {
              width:
                node.getProperties().widthUnit === "px"
                  ? snapshot.width
                  : (node.getWidth() * snapshot.width) / snapshot.initialWidth,
              height:
                node.getProperties().widthUnit === "px"
                  ? snapshot.height
                  : (node.getHeight() * snapshot.height) /
                    snapshot.initialHeight,
            });
          } catch (error) {
            if (error instanceof TypeError || error instanceof RangeError)
              return false;
            throw error;
          }
          $addUpdateTag(HISTORY_PUSH_TAG);
          node.setProperties(properties);
          return true;
        },
        COMMAND_PRIORITY_EDITOR,
      ),
      register(
        RESET_IMAGE_SIZE_COMMAND,
        (payload) => {
          if (!editor.isEditable()) return false;
          const snapshot = snapshotCommandPayload(
            payload,
            "@soeditor/image reset size payload",
            RESET_SIZE_PAYLOAD_PROPERTY_SET,
          );
          if (
            snapshot === null ||
            typeof snapshot.nodeKey !== "string" ||
            snapshot.nodeKey.length === 0
          )
            return false;
          const node = $getNodeByKey(snapshot.nodeKey);
          if (
            !$isImageNode(node) ||
            !node.isAttached() ||
            !isImageEditingAllowed(editor, node, "resize")
          )
            return false;
          const naturalWidth = node.getNaturalWidth();
          const naturalHeight = node.getNaturalHeight();
          if (naturalWidth === undefined || naturalHeight === undefined)
            return false;
          const bounds = imageAspectRatioBounds(
            { width: naturalWidth, height: naturalHeight },
            policy,
          );
          if (bounds === null) return false;
          const width = Math.min(
            bounds.maximumWidth,
            Math.max(bounds.minimumWidth, naturalWidth),
          );
          const height = Math.min(
            policy.maximumHeight,
            Math.max(policy.minimumHeight, width / bounds.ratio),
          );
          const next = mergeImageProperties(node.getProperties(), {
            width,
            height,
            widthUnit: "px",
          });
          if (next === node.getProperties()) return true;
          $addUpdateTag(HISTORY_PUSH_TAG);
          node.setProperties(next);
          return true;
        },
        COMMAND_PRIORITY_EDITOR,
      ),
    );
  } catch (error) {
    const errors: unknown[] = [error];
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
        "Image command registration rollback failed",
      );
    throw error;
  }
}

function snapshotUpdatePayload(payload: unknown): UpdateImagePayload | null {
  const snapshot = snapshotCommandPayload(
    payload,
    "@soeditor/image update payload",
    UPDATE_PAYLOAD_PROPERTY_SET,
  );
  if (snapshot === null) {
    return null;
  }
  const { nodeKey, patch, expectedSrc, expectedProperties } = snapshot;
  if (
    typeof nodeKey !== "string" ||
    nodeKey.length === 0 ||
    (expectedSrc !== undefined && typeof expectedSrc !== "string")
  ) {
    return null;
  }
  return Object.freeze({
    nodeKey,
    patch: patch as ImageNodePatch,
    ...(expectedSrc === undefined ? {} : { expectedSrc }),
    ...(expectedProperties === undefined
      ? {}
      : { expectedProperties: expectedProperties as ImageProperties }),
  });
}

function snapshotResizePayload(payload: unknown): ResizeImagePayload | null {
  const snapshot = snapshotCommandPayload(
    payload,
    "@soeditor/image resize payload",
    RESIZE_PAYLOAD_PROPERTY_SET,
  );
  if (snapshot === null) {
    return null;
  }
  const { targetKey, initialWidth, initialHeight, width, height } = snapshot;
  if (
    typeof targetKey !== "string" ||
    targetKey.length === 0 ||
    !isPositiveFinite(initialWidth) ||
    !isPositiveFinite(initialHeight) ||
    !isPositiveFinite(width) ||
    !isPositiveFinite(height)
  ) {
    return null;
  }
  if (
    snapshot.guard !== undefined &&
    (typeof snapshot.guard !== "string" ||
      snapshot.guard.length > 16384 ||
      snapshot.guard.length === 0)
  )
    return null;
  return Object.freeze({
    ...(snapshot.guard === undefined
      ? {}
      : { guard: snapshot.guard as string }),
    targetKey,
    initialWidth,
    initialHeight,
    width,
    height,
  });
}

function snapshotCommandPayload(
  value: unknown,
  label: string,
  properties: ReadonlySet<string>,
): Readonly<Record<string, unknown>> | null {
  try {
    return snapshotExactDataRecord(value, label, properties);
  } catch (error) {
    if (error instanceof TypeError) {
      return null;
    }
    throw error;
  }
}

function isPositiveFinite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function matchesExpectedProperties(
  current: ImageProperties,
  expected: unknown,
): boolean {
  if (expected === undefined) return true;
  try {
    return imagePropertiesEqual(
      current,
      normalizeImageProperties(expected as ImageProperties),
    );
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) return false;
    throw error;
  }
}
