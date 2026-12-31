# `@soeditor/image`

在 DOM 和 Canvas 中插入图片、图注和文字环绕。资源和画框分别保存于 `image@2` 的 `asset` 与 `frame`，带图注容器使用 `image-figure@2`。导入拒绝旧版本。

## 装配

```ts
import { createEditor } from "@soeditor/core";
import { configExtension } from "@lexical/extension";
import { ImageExtension, INSERT_IMAGE_COMMAND } from "@soeditor/image";
import { ImageResizePluginExtension } from "@soeditor/image/plugins/resize";
import { ImageCaptionPluginExtension } from "@soeditor/image/plugins/caption";
import "@soeditor/image/styles.css";

const editor = createEditor({
  namespace: "example",
  extensions: [
    configExtension(ImageExtension, {
      visualTheme: { borderRadius: 6 },
    }),
    ImageResizePluginExtension,
    ImageCaptionPluginExtension,
  ],
});
editor.dispatchCommand(INSERT_IMAGE_COMMAND, {
  src: "/assets/photo.jpg",
  alt: "示例照片",
  width: 320,
  height: 180,
  naturalWidth: 640,
  naturalHeight: 360,
  widthUnit: "px",
  fit: "contain",
  preserveAspectRatio: true,
  borderColor: "#cbd5e1",
  borderWidth: 1,
  borderRadius: 8,
  layout: "wrap-text",
  alignment: "start",
  wrapMargin: 12,
});
```

`ImageExtension` 支持局部 `ImageConfigInput` 与局部 `ImageVisualThemeInput` 覆写，始终注册 `ImageNode`、`ImageFigureNode`、`ImageCaptionNode` 和文档命令。
缩放和图注操作分别显式启用对应插件；已有图注的正文不依赖 UI 挂载才能被解析或呈现。

## 文档、排版与尺寸

- `ImageNode` 是纯行内原子内容，拥有唯一的冻结 `asset/frame` 定义：
  - `asset` 保存 `src`、`alt`、可选 `title` 以及可选成对的原始尺寸 `naturalWidth` / `naturalHeight`（用于 `RESET_IMAGE_SIZE_COMMAND` 一键恢复原始像素尺寸）。
  - `frame` 保存 `width`、`height`、`widthUnit`（`px | percent`）、`fit`（`contain | cover | fill`）、`preserveAspectRatio`，以及可选单图样式 `borderColor`、`borderWidth`（`0–24`，`0` 表示无边框）、`borderRadius`（`0–1024`）。
- `ImageFigureNode`（`image-figure@2`）是真实块级容器，包含一张 `ImageNode` 和可选 `ImageCaptionNode`，拥有：
  - `placement`: `"block"`（上下断行，支持 `start | center | end`）或 `"wrap-text"`（文字环绕，支持 `start | end` 逻辑浮排，自动适配 LTR/RTL）。
  - `wrapMargin`: 环绕边距（`0–96 px`，默认 `12 px`），可通过 `SET_IMAGE_WRAP_MARGIN_COMMAND` 调整。
  - `alignment` 与 `captionVisible`：对齐动作使用 `SET_IMAGE_ALIGNMENT_COMMAND`；在 `wrap-text` 下切到 `center` 会自动转换为 `block + center`，从 `center` 进入 `wrap-text` 会自动回落到 `start`。
- `ImageCaptionNode` 包含真实 Lexical 文本，支持文本格式、选择、IME 和 history；隐藏图注保留内容。
- 行内转块级/文字环绕会拆分所在块并保留前后内容及格式；块级/环绕转行内保留图片，并把非空图注放入相邻段落。
- DOM Surface 使用逻辑 `float: inline-start / inline-end` 与 CSS 变量渲染环绕边距和单图边框/圆角；Canvas Surface 通过 Render Kernel 通用 `CanvasBlockContainer.float` 与 SkParagraph 多段（band）布局实现同等的多行绕排、命中、选区、光标与光栅绘制，禁止 DOM/Canvas2D 测量回灌。
- `getDefinition()` 返回规范的 `{ asset, frame }`；`getProperties()` 返回供动作与表单使用的冻结属性视图；`setProperties()` 与 `patchProperties()` 更新同一规范定义（支持 `null` 清除可选属性）。
- `frame.widthUnit` 为 `px | percent`。百分比宽高均相对于包含块的可用 inline width，因而保留明确比例；例如 `width: 50, height: 25` 在 400px 的容器中显示为 200×100px。Canvas 在缩放百分比图片时会将最大宽度自动钳制在容器 100% 宽度内。
- 尺寸策略限制正式尺寸动作，不裁剪导入的合法尺寸，也不阻止合法图片的文字描述或边框更新。

## 交互与 UI

```ts
import { createImageInteractionController } from "@soeditor/image/plugins/interaction";
import { mountImageToolbarDOM } from "@soeditor/image/ui/dom";
import "@soeditor/image/ui/styles.css";

const controller = createImageInteractionController(editor);
const unmountController = controller.mount({ container, surfaceMode: "dom" });
const unmountUI = mountImageToolbarDOM({
  controller,
  overlayRoot,
  onFocusEditor,
});
unmountUI();
unmountController();
controller.dispose();
```

同一框架无关控制器管理目标、属性草稿、三种排版模式（嵌入文字 / 文字环绕 / 上下断行）、直接对齐、环绕边距、尺寸预设、恢复原始尺寸、边框与圆角设置、图注开关、资源动作和 JSON 检查动作。

DOM/Canvas 的八方向控点、控框、临时图片预览与实时尺寸 HUD 徽标由 Surface 浮层拥有，不进入图片 DOM 或正文 raster：

- 拖动过程不改 `EditorState`，也不触发正文提前重排；按住 `Shift` 可实时临时反转等比缩放锁定状态；拖动 `n` / `w` / `nw` 等方向控点时预览框锚定对边。
- 松开只提交一个带旧状态 guard 的正式命令；取消（`Escape`）、失去捕获、目标或权限失效及 Surface 释放均清理预览与 HUD；无位移不产生 history。
- `ImageResizePluginExtension` 可以配置 `overlayRoot(root)`，明确指定 DOM 编辑根外的浮层宿主；默认使用编辑根的父容器。

`ImageHostAdapter` 可以定义字段清空、资源更换及上下文操作。宿主可以通过该接口保护自定义节点中的图片。

`registerImageEditingPolicy(editor, predicate)` 按 `insert/properties/resize/layout/align/caption/replace-source/delete` 等动作限制能力，predicate 只回答当前节点与动作。UI disabled 不替代正式命令校验。注册和释放策略时，图片包自行标脏全部 ImageNode 重新派生 DOM/Canvas 呈现（不产生撤销步）；宿主权限变化应表达为“受限时注册、解除时释放”。

## 公共入口

| 入口                      | 内容                                                             |
| ------------------------- | ---------------------------------------------------------------- |
| `@soeditor/image`         | 节点、当前模型、正式命令（含环绕边距与原始尺寸恢复）、策略、主题 |
| `plugins/interaction`     | 共享控制器、冻结快照与宿主适配合同                               |
| `plugins/resize`          | 可选缩放扩展与活动订阅                                           |
| `plugins/caption`         | 可选图注操作扩展                                                 |
| `plugins/toolbar`         | 共享尺寸、环绕边距、边框宽度与圆角预设                           |
| `ui/dom`、`ui/styles.css` | 基于 `@soeditor/toolbar` 的原生默认 UI                           |

JSON 与标准 HTML/clipboard 保存正文，不包含控点、预览、DOM 身份或表单。
HTML 使用 `<img>` 或 `<figure><img><figcaption>`，精确尺寸、环绕与单图边框属性均通过 `IMAGE_HTML_IMPORT_ATTRIBUTES` 白名单往返；宿主 sanitizer 可将其与自身白名单合并，并允许 `figure` / `figcaption` 标准标签，禁止直接放开所有 `data-*` 属性。完整资源 URL 授权和外部 HTML sanitize 仍由宿主负责。

## 边界与验证

当前支持嵌入文字、上下断行、矩形双 Surface 多行文字环绕、图注、单图边框/圆角、原始尺寸恢复与八方向缩放（含 HUD / Shift 锁比 / 对边锚定）。非矩形自定义路径环绕、上传服务、文档内拖放与裁切编辑器不属于本阶段的已实现能力。图片 fit 提供完整显示、裁切填充和拉伸填充。

```bash
pnpm --filter @soeditor/image typecheck
pnpm --filter @soeditor/image test
pnpm --filter @soeditor/image build
pnpm --filter @soeditor/image test:browser
```

浏览器验证覆盖 Chromium（及按需开启的 Firefox/WebKit）的真实指针、选择、文字环绕、HUD/Shift 缩放与键盘操作。
