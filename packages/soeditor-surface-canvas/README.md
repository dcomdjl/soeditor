# `@soeditor/surface-canvas`

在 Canvas 上编辑 Lexical 文档。应用提供画布容器、文字后端和字体，Surface 负责绘制、选区与输入。

## 使用

### Attach

[可直接运行的中文示例](../../apps/examples/src/basic-canvas.ts)加载简体中文与拉丁字体。以下代码只覆盖拉丁文字。

以下示例在 Vite 工作区应用中使用 `?url` 导入资源。应用需声明 `@fontsource/roboto` 和 `canvaskit-wasm` 依赖。先在页面中放置有可见尺寸的容器。

```html
<div id="canvas-editor" style="height: 20rem"></div>
```

```ts
import robotoUrl from "@fontsource/roboto/files/roboto-latin-400-normal.woff?url";
import { createCanvasKitGraphicsProvider } from "@soeditor/canvaskit";
import { createEditor } from "@soeditor/core";
import { attachCanvasSurface } from "@soeditor/surface-canvas";
import { CanvasSurfaceExtension } from "@soeditor/surface-canvas/extension";
import canvasKitWasmUrl from "canvaskit-wasm/bin/canvaskit.wasm?url";

const container = document.querySelector<HTMLElement>("#canvas-editor");
if (!container) throw new Error("Missing #canvas-editor");

const fontResponse = await fetch(robotoUrl);
if (!fontResponse.ok)
  throw new Error(`Font request failed: ${fontResponse.status}`);
const graphicsProvider = await createCanvasKitGraphicsProvider({
  locateFile: (file) =>
    file.endsWith("canvaskit.wasm") ? canvasKitWasmUrl : file,
  fonts: [
    {
      id: "roboto-latin-400",
      family: "Roboto",
      bytes: await fontResponse.arrayBuffer(),
      style: { weight: 400, width: "normal", slant: "upright" },
    },
  ],
});

const editor = createEditor({ extensions: [CanvasSurfaceExtension] });
const surface = attachCanvasSurface(editor, {
  mode: "canvas",
  container,
  options: {
    graphicsProvider,
    textStyle: {
      fontFamilies: ["Roboto"],
      fontSize: 16,
      fontWeight: 400,
      heightMultiplier: 1.5,
      color: { red: 0, green: 0, blue: 0, alpha: 1 },
    },
  },
});

await surface.ready;
```

示例使用 Roboto 的拉丁字体文件。应用应加载能覆盖文档语言的字体。结束编辑时，等 Surface 关闭后再释放 editor。切换到 DOM 时，沿用同一个 editor。

```ts
surface.dispose();
await surface.closed;
editor.dispose();
graphicsProvider.dispose();
```

CanvasKit 不是本包的 production dependency。`CanvasGraphicsProvider` 是 Render Kernel contract，
宿主可以注入 CanvasKit provider 或测试 backend。

候选呈现失败且上一帧仍可保留时，Surface 保持挂载，并通过 `onError` 与
`getDiagnostics()` 的 `PRESENTATION_FAILED` 报告安全诊断。旧帧只在仍符合当前正文与几何版本时
授权输入；否则保留画面但暂停编辑。`getDiagnostics()` 只读取状态，不触发布局或恢复。
同一失败版本不会因输入查询或重绘反复重试；正文、资源、几何变化及显式 `refresh()` 可发起新候选，
成功接受后清除该失败诊断。无法恢复的错误仍以 `SURFACE_FAILED` 终止 Surface。
`onError` 是诊断观察者，其自身抛错不改变呈现与资源生命周期。

### 局部诊断与恢复

默认 `unsupportedNodePolicy: "error"` 保持严格投影。需要在编辑器内修复受损内容时，
创建编辑器时使用 `configExtension(CanvasSurfaceExtension, { unsupportedNodePolicy: "readonly-diagnostic" })`。

- 普通文字的大小写转换和可安全省略的装饰样式会显示原始文字和虚线提示，保留 UTF-16 选区、
  输入和 IME。诊断为 `DEGRADED_TEXT`，不自动写回正文。宿主可按 `nodeKey` 定位，清除异常格式后诊断随新帧消失。
- 无法确认展示安全的文字样式、未注册节点和投影抛错的原子节点使用只读占位。
  `UNSUPPORTED_NODE` 包含节点键和类型，适配器异常另带 `adapterId`。结构错误和不完整的 source map 仍会拒绝候选。
- `captureTargets()` 和 `renderTargets()` 检查所有正式 flow 的内容完整性。诊断的
  `outputIntegrity` 为 `degraded` 或 `incomplete` 时拒绝整份输出。`complete` 警告不会阻止输出。
  `CAPTURE_CANVAS_VIEW_COMMAND` 仍允许截取诊断视图供排障。
- 挂载后可容纳外部辅助节点。Surface 只接收自有输入和交互事件。自有资源丢失、替换或顺序错误仍会终止会话。
  终态清理后会先释放租约再通知 `onError`。可恢复的 `PRESENTATION_FAILED` 保留租约，宿主切换前应核对会话快照。

宿主追加字体后，可调用 `surface.refresh()` 立即派生新帧。下一次输入或需要当前几何的查询也会检查字体版本。
若新字体仍无法覆盖文字，旧帧只用于恢复显示，不会授权基于过期几何的输入。字体网络请求仍由宿主发起。

## 公共入口

- `@soeditor/surface-canvas` 用于应用挂载。
- `@soeditor/surface-canvas/extension` 用于节点适配器、文档编排和宿主几何查询。
- `@soeditor/surface-canvas/testing` 提供测试辅助接口。

## Authoring SPI

产品 Canvas adapter/composer 必须从：

```ts
import {
  CanvasSurfaceExtension,
  defineCanvasNodeAdapter,
} from "@soeditor/surface-canvas/extension";
```

禁止恢复 `@soeditor/core/extension`，也禁止 deep import本包 runtime。

`context.blockGrid()` 可声明 `inlineOverflow: "scroll"`。轨道尺寸继续由产品与 Kernel 持有；
Kernel 派生 `inlineViewportWidth` 并为超宽 grid 留出独立原生 scrollbar gutter。Surface 把完整
source 分为固定区域与可滚动区域；`renderScope` 按当前 layout subtree 限定绘制与 source ownership，
使容器边框留在固定层，再复用 Scene 的可逆 placement 变换，不修改 flow/story 几何。
同一 grid 的物理续片共享偏移；水平滚轮、Shift+滚轮和滚动条键盘操作只改变视图。Readonly
允许滚动，composition 暂停滚动，Surface 卸载释放全部原生事件与视图。产品应只在需要独立
滚动的外层 grid 声明此能力。

### 追加行内呈现

`CanvasSurfaceExtension.output.registerInlinePresentationSource(source)` 注册与现有 adapter
正交的装饰提供方。`CanvasInlinePresentationSource.$read(node)` 在当前 immutable EditorState
中返回 `decorations` 和 `textStyle`；不允许改变正文、节点 key、子树或编辑能力。`subscribe`
只发布呈现上下文变化，Surface 负责失效 layout、viewport 几何及订阅清理，不追加 Lexical update。
注册发生在首次 Surface 挂载之前，运行时更新提供方的上下文。

文字 run、inline、atom 和文本 block 可承载该呈现。文字 run 的装饰支持换行，进入 SkParagraph
并保留显式 source anchor；每个当前文字 run 的正文仍必须与 TextNode 完全相同。字段 prefix/
suffix 与新增装饰保持确定顺序，来源和 immutable 数据继续经过现有 projection 边界校验。
装饰可附带 `visual: CanvasAtomVisual[]`，复用图片、文字等 atom 视觉能力；其 `text` 仍作为
可读替代内容。此处 visual 不接受独立 selection 或 interaction，布局产物标记 `sourceFree`，
命中映射回声明的正文锚点，不进入对象选择和删除集合。

渲染、输入与状态边界见 [架构规范](../../docs/architecture.md) 和 [Canvas 扩展指南](../../docs/extensions.md)。

## Caret geometry diagnostics

Canvas 首次原生输入焦点由统一 handoff 准备：selection → accepted input geometry → textarea focus。
`surface.focus()` 在尚无选区时使用现有 headless 默认末端策略建立插入点，正文 JSON 不变；已有选区
保持。可编辑同 block replacement range 在 compositionstart 前已有起点 native anchor，仍隐藏 visible
caret。`input.focus-prepared` 诊断记录首次 focus 前的 authority 与最终 host/client rect，可与随后的
native composition 事件对照。

在 attach Canvas Surface 之前于浏览器控制台同时开启输入事务和最终 caret 诊断（开关只在 attach 时
读取一次；关闭状态下不挂载任何诊断，attach 后再开启需重新 attach）：

```js
globalThis.__SOEDITOR_CANVAS_IME_DEBUG__ = true;
globalThis.__SOEDITOR_CARET_DEBUG__ = true;
console.clear();
```

`[soeditor:canvas-ime]` 按 sequence 记录 native event/buffer 长度、composition session/revision、
anchor resolve/reject、visual placement、Accepted Input Presentation 与最终 caret/textarea DOM
materialization；`[soeditor:caret]` 只记录最终位置变化，`surface` 为 `canvas`，包含
formal/composition source、block/offset/affinity 的 `visualPoint`、canonical `lexicalPoint`、可选
`inlineCaret` action、visual placement 以及
scene/host/client CSS rect。相同 blink/repaint 会去重；关闭 authority
时只输出一次 `position-cleared`。在 Console 过滤 `soeditor:` 后复现一次即可导出完整时序。删除开关
只会静默已挂载的 logger，并在下次 attach 时不再挂载诊断：

```js
delete globalThis.__SOEDITOR_CANVAS_IME_DEBUG__;
delete globalThis.__SOEDITOR_CARET_DEBUG__;
```

两类诊断都不记录正文、preedit、clipboard 或 URL，也不参与 layout/input authority。

## 几何与宿主交互

- `CANVAS_POINTER_TARGET_COMMAND` 在 pointerdown 有有效命中时发布目标节点，监听器可返回 `false` 继续正常交互。
- `RESOLVE_CANVAS_NODE_RECT_COMMAND` 返回可见的内容框，可用 `scope: "owner"` 查询完整外框。跨页节点可通过 viewport point 选择呈现实例。
- `createInlineOwnerOutlinePath(rects, outset, radius)` 把同一呈现实例的行片段转换为 SVG 轮廓路径，可用于宿主高亮。
- `navigationCommand` 接收已解析的边界动作，`focusSource` 发布控件焦点及轮廓样式。`nodeSelection: "whole"` 声明显式对象选区，`ownerSelection: "whole"` 单独声明方向键整选行为。

Canvas 的正文排版、选区和查找几何来自当前已绘制的布局。逐节点可访问 DOM 与浏览器原生查找由 DOM Surface 提供。

## Composer 区域交互与视图截图

composer 可用纯 `getSelectionKey(): string` 声明影响 placement 的选区依赖。运行时只在前后 key
一致时直接刷新选区；key 改变会重走组合，已有 flow 与 Kernel fragmentation 仍按正常依赖复用。
区域激活由原生 `dblclick` 事件触发；`pointerdown` 只处理普通选区、拖拽和缩放，
不把 `PointerEvent.detail` 当作跨浏览器的双击计数。可选 `activationHint` 为纯文本提示，
经 composer／Scene 校验后与同一次 accepted 命中一起路由到可清理的 Surface tooltip。
区域激活须命中 target 内的实际内容或显式 `interactionRect`，不能由最近内容回退触发。
target 外空白与 target 间隙不显示激活提示，也不切换区域；普通正文的空白定位与拖拽续接仍可使用最近内容。
`CanvasVisualFragmentPlacement.interactionRect` 是 target-local 的空白激活区域，不参与 source
几何或文字布局。`CanvasTargetDecoration` 支持 `layer: "foreground"` 和 `[0,1]` opacity，
在 composer placement plan 边界校验一次后，经 scene、raster transform、display-list 传递。
原生 DOM overlay 同样消费所在 placement 的激活策略：失活时使用 inert/pass-through，
前景装饰按相同 accepted 几何覆盖到 overlay 上，不能让 iframe、视频控件等绕过 story 输入限制。

`RESOLVE_CANVAS_SELECTION_TARGET_COMMAND` 读取已接受选区的 visual occurrence，供产品把重复
source 对应到当前 target，不保存第二份逻辑 selection。
`RESOLVE_CANVAS_SELECTION_RECTS_COMMAND` 同步读取当前可见文本选区片段，返回 client CSS pixels 的
`{x,y,width,height,targetId,placementId}[]`，按绘制顺序排列，复用 selection paint 的 SkParagraph
行几何、呈现实例去重和裁剪。无有效 Accepted Presentation 时不调用 resolve；无可见选区时返回
空数组。宿主可定位浮动工具栏，不应缓存旧矩形或使用这些几何反向修改正文布局。
`RESOLVE_CANVAS_SOURCE_RECTS_COMMAND` 接收 `{ nodeKey, resolve }`，以当前 Accepted EditorState
中的节点边界解析真实 source range，返回矩形数组。普通 TextNode 和
`editing: "children"` 的 inline 容器（例如 Mark）无需变更当前 selection 即可定位。
结果包含 `{x,y,width,height,targetId,placementId}`，共享选区的 SkParagraph 原生行几何、
placement transform、viewport 裁剪和 client CSS pixel 转换；独立分页与重复呈现实例都按 paint
顺序返回，不受当前选区的 preferred occurrence 限制。节点不存在、没有内容或无法映射时返回
空数组；无当前 Accepted authority 时命令返回 false 且不调用 resolve。此命令不返回整段落兜底
矩形，不使用 DOM/Canvas2D 测量文字，不安装临时 Lexical selection。宿主应重新查询有效几何，并按
targetId/placementId 区分可见实例；完整 atomic/结构 owner 的盒几何仍使用 NODE_RECT。
`CAPTURE_CANVAS_VIEW_COMMAND` 返回
当前已挂载 raster 的 `{dataUrl,width,height}[]`，按布局顺序逐个重画到 scratch canvas，移除
选区、瞬态交互和 target 装饰，不触碰 live canvas。资源在每个 raster 完成或失败后释放。
截图只覆盖当前已挂载视图（含 overscan），不是完整文档导出；输入法组合或无当前 accepted
presentation 时返回 false。

连续流与分页都按视口挂载瓦片，多个瓦片可以属于同一 target。默认活动光栅预算为 256 MiB，
可通过 `maxActiveRasterBytes` 设置。预算包括挂载画布及一份共享绘制缓冲的峰值估算，
不涵盖字体、图片缓存或浏览器的额外显存。预算紧张时减少预绘、缩小瓦片，必要时降低屏幕光栅分辨率。
这不会改变正文、纸张尺寸、命中坐标、`getZoom()` 或完整输出的精度。极端尺寸或不足以建立光栅窗口的
预算仍会报告 `CANVAS_RASTER_BUDGET_EXCEEDED`。

需要完整输出时，宿主调用 `await surface.captureTargets()`。它按已接受的 composer target 顺序逐个离屏重绘，
返回带 `targetId`、未缩放 CSS 像素宽高和 PNG `dataUrl` 的数组。固定按两倍分辨率输出，不依赖当前视口、缩放或
屏幕 DPR。它复用视图截图的绘制与资源管理，去除文字和网格选区、交互状态及 target 装饰。
连续流、组合中、过期呈现、图片加载或绘制失败、超出栅格预算时拒绝输出。宿主按领域的页序和尺寸组织打印，不把视口瓦片当作物理页。
输出包含 Canvas 绘制内容，宿主的 DOM 浮层不在其中。

宿主可使用 `surface.renderTargets` 对接矢量输出后端。
该同步函数按同一正式帧逐个绘制所有 composer target，复用屏幕的 Display List 编译与执行，排除视口损伤区、
编辑装饰和临时选区。回调仅接收 target 标识和逻辑宽高并返回 `VectorSurface`。该能力会向可信输出后端
提供字体字节和图片来源，宿主应管理字体授权及外部资源访问。组合中、连续流和过期帧无法使用此入口。

Composer 的 `CanvasVisualTargetAppearance.labels` 可声明只读 `CanvasTargetLabel`（文字、目标坐标、
上下锚定、前景及背景色）。Surface 在自己的 overlay 内按已接受 target 几何挂载，最后一个瓦片回收时
同时移除标签。标签不接收 pointer，不改变 layout/source/selection，也不进入干净 raster 截图。

### 矩形结构容器

产品通过 `context.blockContainer(node, { children, boxStyle })` 声明通用矩形盒。
`boxStyle` 与段落盒使用同一 typed schema 和不可变快照校验；宽度、边距和每页
分片容量由 Render Kernel 计算，产品不得回灌 DOM 测量结果。

`RESOLVE_CANVAS_NODE_RECT_COMMAND` 支持结构容器：`scope: "owner"` 返回当前
accepted 物理分片的 border box，默认 content scope 返回 content box。查询根据
当前挂载、缩放、滚动及可见 placement 转换到 viewport；`point` 可选择跨页的某个
可见 occurrence。透明容器从 accepted 后代布局取得当前 placement 内的包围范围。
调用方应在定位时重新查询；没有可见 accepted 几何时命令返回 `false`。

## Validation

```bash
pnpm --filter @soeditor/surface-canvas typecheck
pnpm --filter @soeditor/surface-canvas test
pnpm --filter @soeditor/surface-canvas build
```
