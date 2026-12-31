import {
  $getNodeByKey,
  $getSelection,
  $getNearestNodeFromDOMNode,
  $isElementNode,
  COMMAND_PRIORITY_LOW,
  HISTORY_PUSH_TAG,
  SKIP_DOM_SELECTION_TAG,
  mergeRegister,
  type LexicalEditor,
} from "lexical";
import {
  CANVAS_POINTER_TARGET_COMMAND,
  RESOLVE_CANVAS_NODE_RECT_COMMAND,
} from "@soeditor/surface-canvas/extension";
import {
  getEditorSurfaceSource,
  getSurfaceCompositionSource,
  isEditorComposing,
} from "@soeditor/core/surface";
import { isImageCaptionEnabled } from "../../editing/caption-capability.js";
import {
  $selectedImage,
  imageFigure,
  imageAlignment,
  imageLayoutFromNode,
  imageWrapMargin,
} from "../../editing/selection-target.js";
import {
  SET_IMAGE_LAYOUT_COMMAND,
  SET_IMAGE_ALIGNMENT_COMMAND,
  SET_IMAGE_WRAP_MARGIN_COMMAND,
  TOGGLE_IMAGE_CAPTION_COMMAND,
  type ImageLayout,
} from "../../editing/layout.js";
import { $isImageNode, type ImageNode } from "../../document/image-node.js";
import { IMAGE_CONTENT_DOM_ATTRIBUTE } from "../../document/image-dom.js";
import {
  getImageCommandDimensionPolicy,
  REMOVE_IMAGE_COMMAND,
  RESET_IMAGE_SIZE_COMMAND,
  UPDATE_IMAGE_COMMAND,
  type UpdateImagePayload,
} from "../../editing/commands.js";
import {
  getImageResizeSnapshot,
  subscribeImageResize,
} from "../../interaction/resize-state.js";
import { isImageEditingAllowed } from "../../editing/editing-policy.js";
import { dimensionsSatisfyImagePolicy } from "../../model/image-dimension-policy.js";
import {
  DEFAULT_IMAGE_WRAP_MARGIN,
  MAX_IMAGE_BORDER_RADIUS,
  MAX_IMAGE_BORDER_WIDTH,
  MAX_IMAGE_WRAP_MARGIN,
  MAX_PERSISTED_IMAGE_DIMENSION,
  normalizeImageProperties,
  normalizeImageWrapMargin,
  type ImageProperties,
  type ImageFit,
  type ImageAlignment,
  type ImageNodePatch,
} from "../../model/image-definition.js";

export { imageLayoutFromNode };

export interface ImagePropertiesDraft {
  readonly src: string;
  readonly alt: string;
  readonly title: string;
  readonly width: string;
  readonly height: string;
  readonly layout: ImageLayout;
  readonly alignment: ImageAlignment;
  readonly wrapMargin: string;
  readonly widthUnit: ImageProperties["widthUnit"];
  readonly fit: ImageFit;
  readonly preserveAspectRatio: boolean;
  readonly borderColor: string;
  readonly borderWidth: string;
  readonly borderRadius: string;
}

export interface ImagePropertiesForm {
  readonly draft: ImagePropertiesDraft;
  readonly errors: Readonly<
    Partial<Record<keyof ImagePropertiesDraft | "form", string>>
  >;
  readonly conflict: boolean;
}

export interface ImageInteractionSnapshot {
  readonly nodeKey: string;
  readonly definition: ImageProperties;
  readonly layout: ImageLayout;
  readonly alignment: ImageAlignment;
  readonly wrapMargin: number;
  readonly direction: "ltr" | "rtl";
  readonly hasNaturalSize: boolean;
  readonly canResetSize: boolean;
  readonly canEdit: boolean;
  readonly canChangeLayout: boolean;
  readonly canAlign: boolean;
  readonly canCaption: boolean;
  readonly captionVisible: boolean;
  readonly canDelete: boolean;
  readonly canReplaceSource: boolean;
  readonly deleteLabel: string;
  readonly contextActionLabel: string | null;
  readonly json: string | null;
  readonly form: ImagePropertiesForm | null;
}

export interface ImageHostCapabilities {
  readonly visible?: boolean;
  readonly canChangeLayout?: boolean;
  readonly canCaption?: boolean;
  readonly canDelete?: boolean;
  readonly canReplaceSource?: boolean;
  readonly deleteLabel?: string;
  readonly contextActionLabel?: string;
}

/** Callbacks run in a Lexical read/update and must not retain live nodes. */
export interface ImageHostAdapter {
  readonly $getCapabilities: (node: ImageNode) => ImageHostCapabilities;
  readonly $remove?: (node: ImageNode) => boolean;
  readonly $update?: (node: ImageNode, payload: UpdateImagePayload) => boolean;
  readonly $replaceSource?: (node: ImageNode) => boolean;
  readonly $contextAction?: (node: ImageNode) => boolean;
}

export interface ImageInteractionOptions {
  readonly host?: ImageHostAdapter;
}

export interface ImageInteractionMountOptions {
  readonly container: HTMLElement;
  readonly surfaceMode: "dom" | "canvas";
  readonly ownsTarget?: (target: EventTarget | null) => boolean;
}

export interface ImageInteractionRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type ImageInteractionController = ReturnType<
  typeof createImageInteractionController
>;

let nextOwnerId = 0;

function draftOf(
  properties: ImageProperties,
  layout: ImageLayout = "inline",
  alignment: ImageAlignment = "center",
  wrapMargin: number = DEFAULT_IMAGE_WRAP_MARGIN,
): ImagePropertiesDraft {
  return Object.freeze({
    src: properties.src,
    alt: properties.alt,
    title: properties.title ?? "",
    width: String(properties.width),
    height: String(properties.height),
    widthUnit: properties.widthUnit,
    layout,
    alignment,
    wrapMargin: String(wrapMargin),
    fit: properties.fit,
    preserveAspectRatio: properties.preserveAspectRatio,
    borderColor: properties.borderColor ?? "",
    borderWidth:
      properties.borderWidth === undefined
        ? ""
        : String(properties.borderWidth),
    borderRadius:
      properties.borderRadius === undefined
        ? ""
        : String(properties.borderRadius),
  });
}

function parseOptionalNumber(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (trimmed === "") return undefined;
  return Number(trimmed);
}

function draftPatch(
  draft: ImagePropertiesDraft,
  baseline: ImageProperties,
): ImageNodePatch {
  const initial = draftOf(baseline);
  const nextBorderColor = draft.borderColor.trim();
  const nextBorderWidth = parseOptionalNumber(draft.borderWidth);
  const nextBorderRadius = parseOptionalNumber(draft.borderRadius);
  return {
    ...(draft.src === initial.src ? {} : { src: draft.src }),
    ...(draft.alt === initial.alt ? {} : { alt: draft.alt }),
    ...(draft.title === initial.title
      ? {}
      : { title: draft.title === "" ? null : draft.title }),
    ...(Number(draft.width) === baseline.width
      ? {}
      : { width: Number(draft.width) }),
    ...(Number(draft.height) === baseline.height
      ? {}
      : { height: Number(draft.height) }),
    ...(draft.fit === initial.fit ? {} : { fit: draft.fit }),
    ...(draft.preserveAspectRatio === initial.preserveAspectRatio
      ? {}
      : { preserveAspectRatio: draft.preserveAspectRatio }),
    ...(draft.widthUnit === initial.widthUnit
      ? {}
      : { widthUnit: draft.widthUnit }),
    ...(nextBorderColor === initial.borderColor
      ? {}
      : { borderColor: nextBorderColor === "" ? null : nextBorderColor }),
    ...(draft.borderWidth.trim() === initial.borderWidth
      ? {}
      : {
          borderWidth: nextBorderWidth === undefined ? null : nextBorderWidth,
        }),
    ...(draft.borderRadius.trim() === initial.borderRadius
      ? {}
      : {
          borderRadius:
            nextBorderRadius === undefined ? null : nextBorderRadius,
        }),
  };
}

function hasDraftConflict(
  draft: ImagePropertiesDraft,
  baseline: ImageProperties,
  current: ImageProperties,
): boolean {
  const patch = draftPatch(draft, baseline);
  return (Object.keys(patch) as (keyof ImageNodePatch)[]).some((key) => {
    const raw = patch[key];
    const desired =
      raw === null || ((key === "title" || key === "borderColor") && raw === "")
        ? undefined
        : raw;
    return baseline[key] !== current[key] && desired !== current[key];
  });
}

/** Selection and durable attributes remain in Lexical; only form drafts live here. */
export function createImageInteractionController(
  editor: LexicalEditor,
  options: ImageInteractionOptions = {},
) {
  const ownerId = `image-toolbar-${++nextOwnerId}`;
  const ownsTarget = (target: EventTarget | null): boolean => {
    const element = target as Element | null;
    return (
      typeof element?.closest === "function" &&
      element
        .closest("[data-image-toolbar-owner]")
        ?.getAttribute("data-image-toolbar-owner") === ownerId
    );
  };
  let snapshot: ImageInteractionSnapshot | null = null;
  let baseline: ImageProperties | null = null;
  let ratio = 1;
  let baselineLayout: ImageLayout = "inline";
  let baselineAlignment: ImageAlignment = "center";
  let baselineWrapMargin: number = DEFAULT_IMAGE_WRAP_MARGIN;
  let surface: "dom" | "canvas" = "dom";
  let mountedCleanup: (() => void) | null = null;
  let hasUIFocus = () => false;
  let disposed = false;
  const listeners = new Set<() => void>();

  const publish = (next: ImageInteractionSnapshot | null): void => {
    if (JSON.stringify(next) === JSON.stringify(snapshot)) return;
    snapshot = next === null ? null : Object.freeze(next);
    if (next?.form == null) baseline = null;
    for (const listener of [...listeners])
      if (listeners.has(listener)) listener();
  };
  const close = (): void => publish(null);
  const $currentNode = (): ImageNode | null => {
    if (snapshot === null) return null;
    const node = $getNodeByKey(snapshot.nodeKey);
    return $isImageNode(node) && node.isAttached() ? node : null;
  };
  const $readSnapshot = (
    node: ImageNode,
    previous: ImageInteractionSnapshot | null,
  ): ImageInteractionSnapshot | null => {
    const access = options.host?.$getCapabilities(node) ?? {};
    if (!node.isAttached() || access.visible === false) return null;
    const definition = node.getProperties();
    let direction: "ltr" | "rtl" = "ltr";
    for (
      let parent = node.getParent();
      parent !== null;
      parent = parent.getParent()
    ) {
      if ($isElementNode(parent) && parent.getDirection() !== null) {
        direction = parent.getDirection()!;
        break;
      }
    }
    const canEdit =
      !isEditorComposing(editor) && isImageEditingAllowed(editor, node);
    const allows = (action: Parameters<typeof isImageEditingAllowed>[2]) =>
      !isEditorComposing(editor) && isImageEditingAllowed(editor, node, action);
    const layout = imageLayoutFromNode(node);
    const alignment = imageAlignment(node);
    const wrapMargin = imageWrapMargin(node);
    const hasNaturalSize =
      definition.naturalWidth !== undefined &&
      definition.naturalHeight !== undefined;
    const sameTarget = previous?.nodeKey === node.getKey();
    let form = sameTarget && canEdit ? previous.form : null;
    if (form !== null && baseline !== null) {
      const currentWrapMargin = wrapMargin;
      const conflict =
        hasDraftConflict(form.draft, baseline, definition) ||
        (form.draft.layout !== baselineLayout &&
          layout !== baselineLayout &&
          form.draft.layout !== layout) ||
        (form.draft.alignment !== baselineAlignment &&
          alignment !== baselineAlignment &&
          form.draft.alignment !== alignment) ||
        (Number(form.draft.wrapMargin) !== baselineWrapMargin &&
          currentWrapMargin !== baselineWrapMargin &&
          Number(form.draft.wrapMargin) !== currentWrapMargin);
      if (conflict !== form.conflict) {
        const { form: _previousError, ...errors } = form.errors;
        form = Object.freeze({
          ...form,
          conflict,
          errors: Object.freeze(
            conflict
              ? {
                  ...errors,
                  form: "图片的相同属性已被其他操作修改，请取消后重新编辑。",
                }
              : errors,
          ),
        });
      }
    }
    return {
      nodeKey: node.getKey(),
      definition,
      layout,
      alignment,
      wrapMargin,
      hasNaturalSize,
      canResetSize: allows("resize") && hasNaturalSize,
      canChangeLayout:
        allows("layout") &&
        access.canChangeLayout !== false &&
        node.getParent()?.isInline() !== true,
      canAlign: allows("align"),
      canCaption:
        isImageCaptionEnabled(editor) &&
        allows("caption") &&
        access.canCaption !== false &&
        node.getParent()?.isInline() !== true,
      captionVisible:
        imageFigure(node)?.isCaptionVisible() === true &&
        imageFigure(node)?.getChildrenSize() === 2,
      direction,
      canEdit,
      canDelete: allows("delete") && access.canDelete !== false,
      canReplaceSource:
        allows("replace-source") && access.canReplaceSource !== false,
      deleteLabel: access.deleteLabel ?? "删除图片",
      contextActionLabel: access.contextActionLabel ?? null,
      json:
        sameTarget && previous.json !== null
          ? JSON.stringify(node.exportJSON(), null, 2)
          : null,
      form,
    };
  };
  const refresh = (selectionChanged = false): void => {
    if (snapshot === null && !selectionChanged) return;
    const next = editor.read("latest", () => {
      const followSelection =
        selectionChanged &&
        (snapshot === null ||
          (snapshot.form === null && snapshot.json === null && !hasUIFocus()));
      const node = followSelection ? $selectedImage() : $currentNode();
      return node === null ? null : $readSnapshot(node, snapshot);
    });
    publish(next);
  };
  const update = (
    action: (node: ImageNode, current: ImageInteractionSnapshot) => boolean,
  ): boolean => {
    if (disposed) return false;
    let result = false;
    editor.update(
      () => {
        const node = $currentNode();
        if (node === null) return;
        const current = $readSnapshot(node, snapshot);
        if (current !== null) result = action(node, current);
      },
      {
        discrete: true,
        tag: hasUIFocus()
          ? [HISTORY_PUSH_TAG, SKIP_DOM_SELECTION_TAG]
          : HISTORY_PUSH_TAG,
      },
    );
    refresh();
    return result;
  };
  const $updateImage = (
    node: ImageNode,
    payload: UpdateImagePayload,
  ): boolean =>
    options.host?.$update
      ? options.host.$update(node, payload)
      : editor.dispatchCommand(UPDATE_IMAGE_COMMAND, payload);
  const formError = (errors: ImagePropertiesForm["errors"]): void => {
    if (snapshot?.form)
      publish({
        ...snapshot,
        form: Object.freeze({
          ...snapshot.form,
          errors: Object.freeze(errors),
        }),
      });
  };

  return {
    ownerId,
    ownsTarget,
    getSnapshot: (): ImageInteractionSnapshot | null =>
      getImageResizeSnapshot(editor).activeTargetKey === null ? snapshot : null,
    getAnchorRect(): ImageInteractionRect | null {
      if (
        snapshot === null ||
        getImageResizeSnapshot(editor).activeTargetKey !== null
      )
        return null;
      if (surface === "canvas") {
        let rect: ImageInteractionRect | null = null;
        editor.dispatchCommand(RESOLVE_CANVAS_NODE_RECT_COMMAND, {
          nodeKey: snapshot.nodeKey,
          scope: "owner",
          resolve: (value) => {
            rect = value;
          },
        });
        return rect;
      }
      const root = editor.getElementByKey(snapshot.nodeKey);
      const content = root?.querySelector(`[${IMAGE_CONTENT_DOM_ATTRIBUTE}]`);
      if (!content?.isConnected) return null;
      const rect = content.getClientRects()[0];
      return rect
        ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
        : null;
    },
    subscribe(listener: () => void): () => void {
      if (disposed) throw new Error("Image toolbar controller is disposed");
      const lease = () => listener();
      listeners.add(lease);
      return () => {
        listeners.delete(lease);
      };
    },
    close,
    unmount(): void {
      mountedCleanup?.();
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      try {
        mountedCleanup?.();
        close();
      } finally {
        listeners.clear();
      }
    },
    openJson(): void {
      if (snapshot === null) return;
      const next = editor.read(() => {
        const node = $currentNode();
        if (node === null) return null;
        const current = $readSnapshot(node, snapshot);
        return current === null
          ? null
          : {
              ...current,
              form: null,
              json: JSON.stringify(node.exportJSON(), null, 2),
            };
      });
      publish(next);
    },
    closeJson(): void {
      if (snapshot) publish({ ...snapshot, json: null });
      refresh();
    },
    setLayout(
      layout: ImageLayout,
      layoutOptions?: {
        readonly alignment?: ImageAlignment;
        readonly wrapMargin?: number;
      },
    ): boolean {
      if (layout !== "inline" && layout !== "block" && layout !== "wrap-text")
        return false;
      return update(
        (node, current) =>
          current.canChangeLayout &&
          editor.dispatchCommand(SET_IMAGE_LAYOUT_COMMAND, {
            nodeKey: node.getKey(),
            layout,
            ...(layoutOptions?.alignment === undefined
              ? {}
              : { alignment: layoutOptions.alignment }),
            ...(layoutOptions?.wrapMargin === undefined
              ? {}
              : { wrapMargin: layoutOptions.wrapMargin }),
          }),
      );
    },
    setAlignment(alignment: ImageAlignment): boolean {
      if (
        alignment !== "start" &&
        alignment !== "center" &&
        alignment !== "end"
      )
        return false;
      return update(
        (node, current) =>
          current.canAlign &&
          editor.dispatchCommand(SET_IMAGE_ALIGNMENT_COMMAND, {
            nodeKey: node.getKey(),
            alignment,
          }),
      );
    },
    setWrapMargin(wrapMargin: number): boolean {
      return update(
        (node, current) =>
          current.canChangeLayout &&
          editor.dispatchCommand(SET_IMAGE_WRAP_MARGIN_COMMAND, {
            nodeKey: node.getKey(),
            wrapMargin,
          }),
      );
    },
    resetToNaturalSize(): boolean {
      return update(
        (node, current) =>
          current.canResetSize &&
          editor.dispatchCommand(RESET_IMAGE_SIZE_COMMAND, {
            nodeKey: node.getKey(),
          }),
      );
    },
    setBorder(patch: {
      readonly borderColor?: string | null;
      readonly borderWidth?: number | null;
      readonly borderRadius?: number | null;
    }): boolean {
      return update(
        (node, current) =>
          current.canEdit &&
          $updateImage(node, {
            nodeKey: node.getKey(),
            expectedProperties: current.definition,
            patch,
          }),
      );
    },
    replaceSource(): boolean {
      if (snapshot?.canReplaceSource !== true) return false;
      if (options.host?.$replaceSource === undefined) {
        this.openForm();
        return snapshot?.form != null;
      }
      return update(
        (node, current) =>
          current.canReplaceSource && options.host!.$replaceSource!(node),
      );
    },
    toggleCaption(): boolean {
      return update(
        (node, current) =>
          current.canCaption &&
          editor.dispatchCommand(TOGGLE_IMAGE_CAPTION_COMMAND, {
            nodeKey: node.getKey(),
          }),
      );
    },
    setWidth(value: number, unit: ImageProperties["widthUnit"]): boolean {
      return update(
        (node, current) =>
          current.canEdit &&
          $updateImage(node, {
            nodeKey: node.getKey(),
            expectedProperties: current.definition,
            patch: {
              width: value,
              height:
                (value * current.definition.height) / current.definition.width,
              widthUnit: unit,
            },
          }),
      );
    },
    openForm(): void {
      const current = editor.read(() => {
        const node = $currentNode();
        return node === null ? null : $readSnapshot(node, snapshot);
      });
      if (!current?.canEdit) return;
      baseline = current.definition;
      baselineLayout = current.layout;
      baselineAlignment = current.alignment;
      baselineWrapMargin = current.wrapMargin;
      ratio = baseline.width / baseline.height;
      publish({
        ...current,
        json: null,
        form: Object.freeze({
          draft: draftOf(
            baseline,
            baselineLayout,
            baselineAlignment,
            baselineWrapMargin,
          ),
          errors: Object.freeze({}),
          conflict: false,
        }),
      });
    },
    updateDraft(patch: Partial<ImagePropertiesDraft>): void {
      if (!snapshot?.form || !snapshot.canEdit) return;
      const previous = snapshot.form.draft;
      const next = { ...previous, ...patch };
      if (!snapshot.canReplaceSource) next.src = previous.src;
      if (!snapshot.canChangeLayout) {
        next.layout = previous.layout;
        next.wrapMargin = previous.wrapMargin;
      }
      if (!snapshot.canAlign) next.alignment = previous.alignment;
      if (next.layout === "wrap-text" && next.alignment === "center") {
        next.alignment = "start";
      }
      if (
        patch.widthUnit !== undefined &&
        patch.widthUnit !== previous.widthUnit &&
        patch.width === undefined
      ) {
        next.width = patch.widthUnit === "percent" ? "50" : "320";
        next.height = String(Number(next.width) / ratio);
      }
      if (patch.preserveAspectRatio === true && !previous.preserveAspectRatio) {
        const width = Number(previous.width),
          height = Number(previous.height);
        if (width > 0 && height > 0) ratio = width / height;
      }
      if (next.preserveAspectRatio) {
        if (
          patch.width !== undefined &&
          patch.height === undefined &&
          Number(patch.width) > 0
        )
          next.height = String(Number(patch.width) / ratio);
        if (
          patch.height !== undefined &&
          patch.width === undefined &&
          Number(patch.height) > 0
        )
          next.width = String(Number(patch.height) * ratio);
      }
      publish({
        ...snapshot,
        form: Object.freeze({
          ...snapshot.form,
          draft: Object.freeze(next),
          errors: snapshot.form.conflict
            ? snapshot.form.errors
            : Object.freeze({}),
        }),
      });
      refresh();
    },
    cancelForm(): void {
      if (snapshot) publish({ ...snapshot, form: null });
      refresh();
    },
    saveForm(): boolean {
      if (!snapshot?.form || baseline === null || snapshot.form.conflict)
        return false;
      const draft = snapshot.form.draft;
      const errors: Partial<
        Record<keyof ImagePropertiesDraft | "form", string>
      > = {};
      const width = Number(draft.width),
        height = Number(draft.height);
      if (
        !Number.isFinite(width) ||
        width <= 0 ||
        width > MAX_PERSISTED_IMAGE_DIMENSION
      )
        errors.width = `宽度须大于零且不超过 ${MAX_PERSISTED_IMAGE_DIMENSION}。`;
      if (
        !Number.isFinite(height) ||
        height <= 0 ||
        height > MAX_PERSISTED_IMAGE_DIMENSION
      )
        errors.height = `高度须大于零且不超过 ${MAX_PERSISTED_IMAGE_DIMENSION}。`;
      const borderWidth = parseOptionalNumber(draft.borderWidth);
      if (
        borderWidth !== undefined &&
        (!Number.isFinite(borderWidth) ||
          borderWidth < 0 ||
          borderWidth > MAX_IMAGE_BORDER_WIDTH)
      ) {
        errors.borderWidth = `边框粗细须在 0–${MAX_IMAGE_BORDER_WIDTH} px 之间。`;
      }
      const borderRadius = parseOptionalNumber(draft.borderRadius);
      if (
        borderRadius !== undefined &&
        (!Number.isFinite(borderRadius) ||
          borderRadius < 0 ||
          borderRadius > MAX_IMAGE_BORDER_RADIUS)
      ) {
        errors.borderRadius = `圆角须在 0–${MAX_IMAGE_BORDER_RADIUS} px 之间。`;
      }
      let wrapMargin = baselineWrapMargin;
      if (draft.layout === "wrap-text") {
        try {
          wrapMargin = normalizeImageWrapMargin(Number(draft.wrapMargin));
        } catch {
          errors.wrapMargin = `环绕边距须在 0–${MAX_IMAGE_WRAP_MARGIN} px 之间。`;
        }
      }
      let definition: ImageProperties;
      try {
        definition = normalizeImageProperties({
          src: draft.src,
          alt: draft.alt,
          title: draft.title,
          ...(baseline.naturalWidth === undefined
            ? {}
            : {
                naturalWidth: baseline.naturalWidth,
                naturalHeight: baseline.naturalHeight!,
              }),
          width,
          height,
          widthUnit: draft.widthUnit,
          fit: draft.fit,
          preserveAspectRatio: draft.preserveAspectRatio,
          ...(draft.borderColor.trim() === ""
            ? {}
            : { borderColor: draft.borderColor.trim() }),
          ...(borderWidth === undefined ? {} : { borderWidth }),
          ...(borderRadius === undefined ? {} : { borderRadius }),
        });
      } catch {
        if (
          draft.src.trim() === "" ||
          /[\r\n\u2028\u2029]/u.test(draft.src) ||
          draft.src.length > 4096
        )
          errors.src = "请输入有效的图片地址（最多 4096 字符）。";
        if (/[\r\n\u2028\u2029]/u.test(draft.alt) || draft.alt.length > 1024)
          errors.alt = "替代文本须为单行，最多 1024 字符。";
        if (
          /[\r\n\u2028\u2029]/u.test(draft.title) ||
          draft.title.length > 1024
        )
          errors.title = "标题须为单行，最多 1024 字符。";
        if (draft.borderColor.trim() !== "") {
          try {
            normalizeImageProperties({
              ...baseline,
              borderColor: draft.borderColor.trim(),
            });
          } catch {
            errors.borderColor = "请输入合法颜色（如 #2563eb 或 rgb(...)）。";
          }
        }
        if (Object.keys(errors).length === 0)
          errors.form = "图片属性无效，请检查尺寸、边框和排版。";
        formError(errors);
        return false;
      }
      const policy = getImageCommandDimensionPolicy(editor);
      if (
        policy &&
        definition.widthUnit === "px" &&
        !dimensionsSatisfyImagePolicy(definition, policy) &&
        (definition.width !== baseline.width ||
          definition.height !== baseline.height ||
          definition.widthUnit !== baseline.widthUnit)
      ) {
        if (width < policy.minimumWidth || width > policy.maximumWidth)
          errors.width = `宽度须在 ${policy.minimumWidth}–${policy.maximumWidth} 之间。`;
        if (height < policy.minimumHeight || height > policy.maximumHeight)
          errors.height = `高度须在 ${policy.minimumHeight}–${policy.maximumHeight} 之间。`;
      }
      if (Object.keys(errors).length) {
        formError(errors);
        return false;
      }
      const patch = draftPatch(draft, baseline);
      const saved = update((node, current) => {
        if (
          !current.canEdit ||
          current.form?.conflict ||
          (!current.canReplaceSource &&
            patch.src !== undefined &&
            patch.src !== current.definition.src)
        )
          return false;
        if (draft.layout !== current.layout && !current.canChangeLayout)
          return false;
        if (
          draft.layout !== "inline" &&
          draft.alignment !== current.alignment &&
          !current.canAlign
        )
          return false;
        if (
          Object.keys(patch).length > 0 &&
          !$updateImage(node, {
            nodeKey: node.getKey(),
            patch,
            expectedProperties: current.definition,
          })
        )
          return false;
        if (draft.layout !== current.layout) {
          if (
            !editor.dispatchCommand(SET_IMAGE_LAYOUT_COMMAND, {
              nodeKey: node.getKey(),
              layout: draft.layout,
              ...(draft.layout === "inline"
                ? {}
                : { alignment: draft.alignment }),
              ...(draft.layout === "wrap-text" ? { wrapMargin } : {}),
            })
          )
            throw new Error("Validated image layout action failed");
        } else {
          if (
            draft.layout !== "inline" &&
            draft.alignment !== imageFigure(node)?.getAlignment()
          ) {
            if (
              !editor.dispatchCommand(SET_IMAGE_ALIGNMENT_COMMAND, {
                nodeKey: node.getKey(),
                alignment: draft.alignment,
              })
            )
              throw new Error("Validated image alignment action failed");
          }
          if (
            draft.layout === "wrap-text" &&
            wrapMargin !== imageFigure(node)?.getWrapMargin()
          ) {
            if (
              !editor.dispatchCommand(SET_IMAGE_WRAP_MARGIN_COMMAND, {
                nodeKey: node.getKey(),
                wrapMargin,
              })
            )
              throw new Error("Validated image wrapMargin action failed");
          }
        }
        return true;
      });
      if (saved && snapshot) publish({ ...snapshot, form: null });
      else if (!snapshot?.form?.conflict)
        formError({ form: "无法保存图片，请检查当前编辑权限。" });
      return saved;
    },
    remove(): boolean {
      const removed = update(
        (node, current) =>
          current.canDelete &&
          (options.host?.$remove
            ? options.host.$remove(node)
            : editor.dispatchCommand(REMOVE_IMAGE_COMMAND, {
                nodeKey: node.getKey(),
                expectedProperties: current.definition,
              })),
      );
      if (removed) close();
      return removed;
    },
    runContextAction(): boolean {
      const performed = update(
        (node, current) =>
          current.contextActionLabel !== null &&
          (options.host?.$contextAction?.(node) ?? false),
      );
      if (performed) close();
      return performed;
    },
    mount({
      container,
      surfaceMode,
      ownsTarget: isOwnedTarget = ownsTarget,
    }: ImageInteractionMountOptions): () => void {
      if (disposed) throw new Error("Image toolbar controller is disposed");
      if (mountedCleanup !== null)
        throw new Error("Image toolbar controller is already mounted");
      surface = surfaceMode;
      const document = container.ownerDocument;
      const NodeType = document.defaultView?.Node;
      hasUIFocus = () => isOwnedTarget(document.activeElement);
      let pointerTarget: string | undefined;
      let domPointerDown: {
        readonly nodeKey: string;
        readonly x: number;
        readonly y: number;
        readonly pointerId: number;
      } | null = null;
      const resetPointerTarget = () => {
        pointerTarget = undefined;
        domPointerDown = null;
      };
      const onContainerPointerDown = (event: PointerEvent): void => {
        resetPointerTarget();
        if (
          surfaceMode !== "dom" ||
          event.button !== 0 ||
          isEditorComposing(editor) ||
          isOwnedTarget(event.target) ||
          !NodeType ||
          !(event.target instanceof NodeType) ||
          !container.contains(event.target)
        )
          return;
        editor.read(() => {
          const node = $getNearestNodeFromDOMNode(event.target as Node);
          if ($isImageNode(node)) {
            domPointerDown = {
              nodeKey: node.getKey(),
              x: event.clientX,
              y: event.clientY,
              pointerId: event.pointerId,
            };
          }
        });
      };
      const onPointerUp = (event: PointerEvent): void => {
        const down = domPointerDown;
        domPointerDown = null;
        if (
          down === null ||
          surfaceMode !== "dom" ||
          event.pointerId !== down.pointerId ||
          Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5 ||
          isEditorComposing(editor) ||
          isOwnedTarget(event.target) ||
          !NodeType ||
          !(event.target instanceof NodeType) ||
          !container.contains(event.target)
        )
          return;
        const next = editor.read(() => {
          const node = $getNearestNodeFromDOMNode(event.target as Node);
          return $isImageNode(node) && node.getKey() === down.nodeKey
            ? $readSnapshot(node, snapshot)
            : undefined;
        });
        if (next !== undefined) publish(next);
      };
      const onClick = (event: MouseEvent): void => {
        if (
          event.button !== 0 ||
          isEditorComposing(editor) ||
          isOwnedTarget(event.target) ||
          !NodeType ||
          !(event.target instanceof NodeType) ||
          !container.contains(event.target)
        )
          return;
        const target = pointerTarget;
        resetPointerTarget();
        const next = editor.read(() => {
          const node =
            surfaceMode === "dom" &&
            NodeType &&
            event.target instanceof NodeType
              ? $getNearestNodeFromDOMNode(event.target)
              : target === undefined
                ? $selectedImage()
                : $getNodeByKey(target);
          return $isImageNode(node) ? $readSnapshot(node, snapshot) : null;
        });
        publish(next);
      };
      const onOutside = (event: PointerEvent): void => {
        if (
          snapshot === null ||
          snapshot.form !== null ||
          snapshot.json !== null ||
          isOwnedTarget(event.target)
        )
          return;
        if (
          NodeType &&
          event.target instanceof NodeType &&
          container.contains(event.target)
        )
          return;
        close();
      };
      const onKeyDown = (event: KeyboardEvent): void => {
        if (
          !event.defaultPrevented &&
          event.key === "Escape" &&
          !snapshot?.form &&
          snapshot?.json == null
        )
          close();
      };
      const onVisibility = (): void => {
        if (document.visibilityState === "hidden") close();
      };
      let observedRoot = false;
      const surfaceSource = getEditorSurfaceSource(editor);
      let initialSurfaceSession = (() => {
        const snap = surfaceSource.getSnapshot();
        return snap.status === "mounted" ? snap.sessionId : null;
      })();
      const release = mergeRegister(
        editor.registerRootListener(() => {
          if (observedRoot) close();
          observedRoot = true;
        }),
        surfaceSource.subscribe(() => {
          const snap = surfaceSource.getSnapshot();
          const nextSession = snap.status === "mounted" ? snap.sessionId : null;
          if (nextSession !== initialSurfaceSession) {
            initialSurfaceSession = nextSession;
            close();
          }
        }),
        getSurfaceCompositionSource(editor).subscribe(() => refresh()),
        subscribeImageResize(editor, () => {
          for (const listener of [...listeners])
            if (listeners.has(listener)) listener();
        }),
        editor.registerCommand(
          CANVAS_POINTER_TARGET_COMMAND,
          ({ nodeKey }) => {
            if (surfaceMode === "canvas") pointerTarget = nodeKey;
            return false;
          },
          COMMAND_PRIORITY_LOW,
        ),
        editor.registerUpdateListener(({ editorState, prevEditorState }) => {
          const previous = editor.read(prevEditorState, $getSelection);
          const next = editor.read(editorState, $getSelection);
          refresh(previous === null ? next !== null : !previous.is(next));
        }),
        editor.registerEditableListener(() => refresh()),
      );
      document.addEventListener("click", onClick, true);
      container.addEventListener("pointerdown", onContainerPointerDown, true);
      container.addEventListener("pointercancel", resetPointerTarget, true);
      document.addEventListener("pointerup", onPointerUp, true);
      document.addEventListener("pointerdown", onOutside, true);
      document.addEventListener("keydown", onKeyDown);
      document.addEventListener("visibilitychange", onVisibility);
      refresh(true);
      const cleanup = () => {
        if (mountedCleanup !== cleanup) return;
        mountedCleanup = null;
        hasUIFocus = () => false;
        document.removeEventListener("click", onClick, true);
        container.removeEventListener(
          "pointerdown",
          onContainerPointerDown,
          true,
        );
        container.removeEventListener(
          "pointercancel",
          resetPointerTarget,
          true,
        );
        document.removeEventListener("pointerup", onPointerUp, true);
        document.removeEventListener("pointerdown", onOutside, true);
        document.removeEventListener("keydown", onKeyDown);
        document.removeEventListener("visibilitychange", onVisibility);
        release();
        close();
      };
      mountedCleanup = cleanup;
      return cleanup;
    },
  };
}
