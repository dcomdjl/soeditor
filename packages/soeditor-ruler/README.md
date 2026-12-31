# `@soeditor/ruler`

为 DOM 和 Canvas 编辑区挂载标尺，调整段落缩进、页面边距和页眉页脚距离。页面配置由 Pages 保存，拖动预览与显示单位属于界面状态。

## 安装与 Extension 组装

```ts
import { createEditor } from "@soeditor/core";
import { PagesExtension } from "@soeditor/pages";
import { createRulerExtension, RulerExtension } from "@soeditor/ruler";

const editor = createEditor({
  extensions: [PagesExtension, RulerExtension],
});

// 覆盖最小正文保护宽高（96 dpi CSS px）。
const constrainedEditor = createEditor({
  extensions: [
    PagesExtension,
    createRulerExtension({
      minimumTextWidth: 96,
      minimumTextHeight: 72,
    }),
  ],
});
```

没有 `PagesExtension` 时，段落能力仍可工作，页面类手柄自动禁用。`RulerExtension` 自动消费可用的 `CanvasSurfaceExtension` peer；没有 Canvas peer 时文档与 DOM 能力不受影响。

## 使用原生 DOM 视图

先导入独立 UI 样式，再通过 `@soeditor/ruler/ui/dom` 挂载：

```ts
import { mountRulerView, type RulerViewHandle } from "@soeditor/ruler/ui/dom";
import "@soeditor/ruler/ui/styles.css";

const horizontalRoot = document.querySelector<HTMLElement>("#ruler-x")!;
const verticalRoot = document.querySelector<HTMLElement>("#ruler-y")!;
const stage = document.querySelector<HTMLElement>("#editor-stage")!;

const ruler: RulerViewHandle = mountRulerView({
  editor,
  horizontalRoot,
  verticalRoot,
  layoutRoot: stage, // 同时作为拖拽引导线与数值浮层的默认 overlay 容器（全屏安全）
  surfaceMode: "canvas",
  zoom: 100,
  unit: "centimeter",
});

ruler.setViewOptions({ surfaceMode: "dom", zoom: 100 });
ruler.refreshLayout();
ruler.dispose();
```

也可以先显式创建无框架控制器，再将同一控制器传入原生 DOM 视图或自定义框架视图（视图 `dispose()` 不会销毁外部控制器）：

```ts
import { createRulerController } from "@soeditor/ruler/plugins/ruler";
import { mountRulerView } from "@soeditor/ruler/ui/dom";

const controller = createRulerController(editor, {
  surfaceMode: "dom",
  unit: "centimeter",
});
const unmountController = controller.mount();
const view = mountRulerView({
  controller,
  horizontalRoot,
  layoutRoot: stage,
});

// 各自 owner 独立清理
view.dispose();
unmountController();
controller.dispose();
```

挂载约束：

- `horizontalRoot`（及可选 `verticalRoot`）必须已连接、为空、属于同一带 `window` 的 `document` 且互不相同；
- 可选 `layoutRoot` / `overlayRoot` 必须已连接且属于同一 `document`；引导线与浮层默认挂在 `layoutRoot`（绝不隐式侵入 `document.body`），在全屏模式下正常可见；
- 初始化失败会回滚已注册监听与 DOM；`dispose()` 幂等。

## 使用框架无关控制器（自定义 UI）

`@soeditor/ruler/plugins/ruler` 无任何 DOM 或前端框架依赖，可直接对接 React（`useSyncExternalStore`）、Vue 或其他视图层：

```ts
import {
  createRulerController,
  type RulerControllerState,
} from "@soeditor/ruler/plugins/ruler";

const controller = createRulerController(editor, {
  surfaceMode: "dom",
  unit: "centimeter",
  zoom: 100,
});

const unsubscribe = controller.subscribe(() => {
  const state: RulerControllerState = controller.getState();
  renderCustomRuler(state.viewModel);
});
const unmount = controller.mount();

// 拖拽或键盘交互返回结构化结果：committed | noop | readonly | stale | invalid | unsupported | cancelled
const start = controller.beginDrag("paragraph-first-line", 120, 794);
if (start.status === "started") {
  controller.updateDrag(144, { fine: false });
  const result = controller.commitDrag(144, { fine: false });
}
controller.stepHandle("paragraph-end", "decrease", { fine: false });

unmount();
unsubscribe();
controller.dispose();
```

控制器生命周期遵循 `create -> mount() -> cleanup -> 可重挂 / dispose()`：`getState()` 在无语义变化时保持引用稳定，`dispose()` 终止且幂等。

## 标尺控件

| 标尺控件              | 外观与位置                         | 文档语义                                           | 状态 owner                            |
| --------------------- | ---------------------------------- | -------------------------------------------------- | ------------------------------------- |
| 灰白页边距分界线      | 左右/上下页边距灰白交界热区        | 页面左/右/上/下页边距                              | Pages `PageFormat.margins`            |
| 上方蓝色短横条        | 水平标尺上方                       | 段落首行/悬挂缩进（相对 `startIndent` 有符号偏移） | Ruler NodeState `firstLineIndent`     |
| 左侧下方蓝色倒三角    | 水平标尺下方（LTR 左侧，RTL 右侧） | 段落逻辑起始缩进（拖动时与首行短横联动平移）       | Ruler NodeState `startIndent`         |
| 右侧下方蓝色倒三角    | 水平标尺下方（LTR 右侧，RTL 左侧） | 段落逻辑结束缩进                                   | Ruler NodeState `endIndent`           |
| 纵尺页眉/页脚短横指示 | 垂直标尺页眉/页脚区域              | 页眉距页面顶部、页脚距页面底部                     | Pages `headerDistance/footerDistance` |

- 所有段落字段均使用逻辑方向（LTR/RTL 自动镜像），文档不持久化物理 `left/right` 段落缩进。
- 左/右页边距热区紧贴灰白交界线的页边距外侧，与首行短横和起始/结束缩进倒三角在默认值 `0` 下仍彼此独立可达，无中心点重叠。
- 多栏正文文档在水平标尺白区内直接渲染各栏与栏间距（gutter）灰条。

## Surface 能力矩阵

| 能力                    | DOM                      | Canvas                                                    |
| ----------------------- | ------------------------ | --------------------------------------------------------- |
| 左右页边距              | 支持                     | 支持                                                      |
| 上下页边距与页眉/页脚   | 不适用（DOM 连续视图）   | 支持（垂直标尺仅在 Canvas 显示）                          |
| 段落逻辑 start/end 缩进 | 支持                     | 支持                                                      |
| 首行/悬挂缩进           | 支持，使用 `text-indent` | 不支持，UI 诚实禁用并标记 `unsupported`，非零 fail closed |
| 多栏栏间距可视化与约束  | 支持                     | 支持                                                      |
| 任意 tab stop           | 不支持                   | 不支持                                                    |

`getRulerSurfaceCapabilities(surfaceMode)` 提供统一能力查询；CanvasKit 公共 `ParagraphStyle` 在提供权威首行/悬挂行几何合同前，Canvas 侧不通过假空格、双段落或 Canvas2D 测量伪造排版。

## 样式定制

样式均以 `.soeditor-ruler-*` 为前缀，导出自 `@soeditor/ruler/ui/styles.css`。主要可覆盖变量：

```css
.document-rulers .soeditor-ruler-horizontal,
.document-rulers .soeditor-ruler-vertical {
  --soeditor-ruler-horizontal-size: 24px;
  --soeditor-ruler-vertical-size: 24px;
  --soeditor-ruler-chrome-bg: #f8f9fa;
  --soeditor-ruler-bg: #ffffff;
  --soeditor-ruler-margin: #e8eaed;
  --soeditor-ruler-gutter: #e8eaed;
  --soeditor-ruler-border: #dadce0;
  --soeditor-ruler-tick: #9aa0a6;
  --soeditor-ruler-tick-half: #80868b;
  --soeditor-ruler-label: #5f6368;
  --soeditor-ruler-margin-label: #70757a;
  --soeditor-ruler-handle: #4285f4;
  --soeditor-ruler-active: #1a73e8;
  --soeditor-ruler-guide: rgb(26 115 232 / 78%);
  --soeditor-ruler-tooltip-bg: #3c4043;
  --soeditor-ruler-tooltip-fg: #ffffff;
  --soeditor-ruler-z-index: 100;
}
```

## 公共入口速查

| 入口                            | 职责                                                                   |
| ------------------------------- | ---------------------------------------------------------------------- |
| `@soeditor/ruler`               | Extension、NodeState、stale-safe commands、snapshot、几何/交互纯函数   |
| `@soeditor/ruler/plugins/ruler` | 无框架控制器 `createRulerController`、`buildRulerViewModel` 与动作类型 |
| `@soeditor/ruler/ui/dom`        | 原生 DOM 视图 `mountRulerView` 与默认标签                              |
| `@soeditor/ruler/ui/styles.css` | 默认 DOM 视图样式与 CSS tokens                                         |

## 验证

```bash
pnpm --filter @soeditor/ruler typecheck
pnpm --filter @soeditor/ruler test
pnpm --filter @soeditor/ruler build
pnpm check:workspace
```
