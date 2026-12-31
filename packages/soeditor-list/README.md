# `@soeditor/list`

用官方 `@lexical/list` 节点编辑项目列表、编号列表和待办列表，支持 DOM 与 Canvas。

## 使用

```ts
import { createEditor } from "@soeditor/core";
import { ListExtension } from "@soeditor/list";
import { attachCanvasSurface } from "@soeditor/surface-canvas";
import { CanvasSurfaceExtension } from "@soeditor/surface-canvas/extension";
import "@soeditor/list/styles.css";

const editor = createEditor({
  extensions: [CanvasSurfaceExtension, ListExtension],
});

const surface = attachCanvasSurface(editor, {
  mode: "canvas",
  container,
  options: { graphicsProvider, textStyle: hostTextStyle },
});

await surface.ready;

surface.dispose();
await surface.closed;
editor.dispose();
```

`graphicsProvider` 由宿主创建并在最后一个 Surface 销毁后释放，`hostTextStyle` 必须引用其固定字体域中已注册的 family。字体域需要覆盖正文和普通列表 marker（包括 `• / ◦ / ▪`）；缺字会由 Canvas Surface fail closed，不能依赖 Canvas2D 或系统字体补画。Checklist 使用本包的 Surface-neutral chrome/vector recipe，不依赖 checkbox 字符。

## 能力与边界

| 能力                            | 当前行为                                                                                                                                        |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| ordered / bullet / check schema | 复用官方 `ListNode` / `ListItemNode`                                                                                                            |
| commands / transforms / history | 复用官方 `ListExtension`（支持配置 `hasStrictIndent`、`shouldPreserveNumbering`）与 `CheckListExtension`（支持配置 `disableTakeFocusOnClick`）  |
| 受控产品命令                    | `TOGGLE_CHECK_LIST_ITEM_COMMAND`（可选 `checked` / `expectedChecked`）、`SET_LIST_TYPE_COMMAND`、`UNWRAP_LIST_COMMAND`                          |
| Canvas projection               | `ListNode` → `editing: "children"` 的 block-container；普通 item → `editing: "text"` 的 marker block，并透传 `paragraphStyle`（对齐与书写方向） |
| ordered marker                  | 官方 `ListItemNode.getValue()`，支持自定义 start                                                                                                |
| bullet marker                   | DOM/Canvas 都按官方总 depth（含所有列表类型）循环 `•`、`◦`、`▪`                                                                                 |
| checklist marker                | DOM/Canvas 共用 20px chrome/vector recipe；点击 dispatch Lexical command                                                                        |
| nested list                     | 保留嵌套 block；canonical wrapper item 不产生额外行或 marker                                                                                    |
| hanging indent                  | marker 与正文列分离，soft-wrap 后各行保持同一正文 x                                                                                             |
| source mapping                  | 真实 TextNode key/range 进入 Render Kernel layout source ranges                                                                                 |
| DOM 状态                        | 官方 ARIA + hover/focus-visible/checked/readonly/reduced-motion 样式                                                                            |
| Canvas 可访问 DOM               | 不提供；需要辅助技术交互时使用 DOM Surface                                                                                                      |

已知限制：默认 marker 列宽为 24px（checklist 20px），宿主可通过 `ListConfig.metrics` 显式定制；但 DOM 与 Canvas 仍不按编号位数自适应列宽，超出 `markerWidth` 时有序编号仍可能贴近或重叠正文。`focus-visible`、hover 与 readonly 样式有合同与 DOM 状态测试，但不等于完整辅助技术认证。

Fail-closed 边界：

- 没有 `ListNode` 父节点的非 wrapper `ListItemNode`，adapter 直接抛错，不静默 flatten。
- canonical nested wrapper 必须恰好投影出一个 `block-container`，否则抛错。
- 产品命令只作用于 editable、已挂载的合法目标节点；`TOGGLE_CHECK_LIST_ITEM_COMMAND` 的 `expectedChecked` 与 live 状态不符时拒绝 stale activation。
- 本包不创建第二套 list selection、history、clipboard 或文档 schema。

## 样式

使用 `ListConfig.visualTheme` 和 `metrics` 同时设置 DOM 与 Canvas 的颜色、标记宽度和间距。默认间距为 8px，层级缩进为 `1.25lh`。DOM 宿主也可以在 editor 容器上设置 `--soeditor-list-*` 变量。

## 公共 API

- `@soeditor/list`
  - `ListExtension`、`ListConfig`（支持局部 `visualTheme`、可选 `metrics` 及官方信号配置）、`DEFAULT_LIST_VISUAL_THEME`、`DEFAULT_LIST_PRESENTATION_METRICS`、`listVisualThemeToDomCssVariables` 与相关主题/几何类型。
  - `getListRenderPlan(editor)` / `ListRenderPlan`：取得当前 Extension 的同一份只读 recipe，供宿主向导出适配器传递颜色、marker geometry 与 checkmark path。
  - 官方 Lexical nodes、node helpers、mutation helpers、commands 与序列化类型。
  - `TOGGLE_CHECK_LIST_ITEM_COMMAND`、`SET_LIST_TYPE_COMMAND`、`UNWRAP_LIST_COMMAND` 与对应 payload 类型。

Canvas adapters、命令注册、DOM theme factory、主题标准化函数和官方底层 `register*` 都由 `ListExtension` 统一拥有，不从包根导出，宿主不能绕过 Extension graph 形成第二条注册路径。

## 验证

```bash
pnpm --workspace-root exec turbo run typecheck test build --filter=@soeditor/list
pnpm --filter @soeditor/list test:browser
```
