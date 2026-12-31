# `@soeditor/table`

用官方 Lexical 表格节点编辑 DOM 和 Canvas 表格。支持范围见 [能力矩阵](./CAPABILITIES.md)。

[运行示例](https://dcomdjl.github.io/soeditor/?example=table) · [接入与跨页说明](../../docs/table-editor.md) · [依赖补丁](../../patches/README.md)

## 基础使用

```ts
import { $createTableNodeWithDimensions } from "@lexical/table";
import { createEditor } from "@soeditor/core";
import { attachDomSurface } from "@soeditor/surface-dom";
import { DEFAULT_TABLE_VISUAL_THEME, TableExtension } from "@soeditor/table";
import "@soeditor/table/styles.css";
import { $getRoot, configExtension } from "lexical";

const editor = createEditor({
  extensions: [
    configExtension(TableExtension, {
      defaultColumnWidth: 120,
      minimumColumnWidth: 40,
      minimumRowHeight: 40,
      cellPadding: 8,
      visualTheme: DEFAULT_TABLE_VISUAL_THEME,
    }),
  ],
});
editor.update(() => {
  $getRoot().append($createTableNodeWithDimensions(3, 3, true));
});
attachDomSurface(editor, { mode: "dom", root: editorRoot });
```

Canvas 与增强能力在 `createEditor()` 前组合进 Extension 图：

```ts
import { CanvasSurfaceExtension } from "@soeditor/surface-canvas/extension";
import { TableCanvasPluginExtension } from "@soeditor/table/plugins/canvas";
import { TableControlsPluginExtension } from "@soeditor/table/plugins/controls";
import { TableEditingPluginExtension } from "@soeditor/table/plugins/editing";
import { TableResizePluginExtension } from "@soeditor/table/plugins/resize";
import "@soeditor/table/plugins/controls/styles.css";
import "@soeditor/table/plugins/resize/styles.css";

const editor = createEditor({
  extensions: [
    TableExtension,
    CanvasSurfaceExtension,
    TableCanvasPluginExtension,
    TableEditingPluginExtension,
    TableControlsPluginExtension,
    TableResizePluginExtension,
  ],
});
```

## 入口

| 入口                               | 内容                                                                 |
| ---------------------------------- | -------------------------------------------------------------------- |
| `@soeditor/table`                  | `TableExtension`、行/边框/分页 NodeState API、呈现刷新、visual theme |
| `@soeditor/table/plugins/canvas`   | `TableCanvasPluginExtension`（Canvas 投影）                          |
| `@soeditor/table/plugins/editing`  | 结构/属性/行属性命令、`$getTableEditingState()`                      |
| `@soeditor/table/plugins/controls` | `TableControlsPluginExtension`、`TABLE_CONTROLS_ACTION_COMMAND`      |
| `@soeditor/table/plugins/resize`   | `TableResizePluginExtension`、列宽/行高命令                          |
| `@soeditor/table/plugins/nested`   | `NestedTablePluginExtension`（实验性，允许创建嵌套表格）             |
| `@soeditor/table/plugins/toolbar`  | 无框架 `createTableToolbarController` 与属性会话类型                 |
| `@soeditor/table/ui/dom`           | DOM 默认视图：Controls、Resize、属性面板、工具栏锚点                 |
| `@soeditor/table/*.css`            | 基础表格、Controls、Resize、默认 UI 样式（显式导入）                 |

官方节点、`INSERT_TABLE_COMMAND` 与 JSON 类型直接从 `@lexical/table` 导入；本包不转导出。

## TableConfig

| 字段                     | 默认     | 含义                                                 |
| ------------------------ | -------- | ---------------------------------------------------- |
| `columnSizing`           | `"auto"` | 未持久化列宽时按可用宽度分配；`"fixed"` 使用默认列宽 |
| `defaultColumnWidth`     | 必填     | 首选/固定列宽                                        |
| `minimumAutoColumnWidth` | `24`     | 自动分配下界；首次拖动时未拖动列的固化下界           |
| `minimumColumnWidth`     | 必填     | 被拖动列与整组程序化写入的下界                       |
| `minimumRowHeight`       | 必填     | 行高下界                                             |
| `cellPadding`            | 必填     | 单元格内边距                                         |
| `minimumLineHeight`      | `20`     | 空单元格的结构行高下界（不拥有正文 typography）      |
| `headerFontWeight`       | `600`    | 表头字重，DOM 与 SkParagraph 同值                    |
| `repeatedHeaderRows`     | `"none"` | Canvas 分页续页重复首部表头：`"repeat-leading"`      |
| `showHiddenRows`         | `false`  | 宿主 signal：创作时是否显示隐藏行                    |
| `visualTheme`            | 必填     | 共享颜色 token（含 `hiddenRow`），在配置边界一次校验 |

配置和宿主门只在 Extension 构建时校验一次；门属于可信宿主配置，不做吞异常兜底。

## 运行时结构编辑许可

宿主门都是产品中立的“当前是否允许”，类型为 Lexical `ReadonlySignal<boolean>`
（`@lexical/extension` 的 `signal` / `computed`）：

```ts
const structureEditing = signal(false);
configExtension(TableEditingPluginExtension, { structureEditing });
configExtension(TableResizePluginExtension, { enabled: resizeSignal });
configExtension(TableExtension, { showHiddenRows: hiddenRowsSignal });

structureEditing.value = true; // 切换结构编辑许可
```

结构许可控制增删行列、移动、合并/拆分、删除表格与末格 Tab 增行；单元格内容与属性不受它
限制。尺寸由 Resize 的 `enabled` 独立控制。正式命令每次执行都会重新读取门的当前值。

拥有该门的 Extension 订阅它：取值变化时在一次 discrete update 中标脏全部 TableNode，DOM 与
Canvas 从同一快照重新派生呈现（带 `HISTORY_MERGE_TAG`，不修改正文、不产生撤销步）。宿主
不需要也没有手动刷新入口。省略的门使用固定默认值，不注册订阅。

## 编辑命令与状态

`@soeditor/table/plugins/editing` 的命令只携带稳定 key 与值：插入/追加/删除行列、合并/拆分、
`CLEAR_TABLE_CELL_CONTENTS_COMMAND`、`DELETE_TABLE_COMMAND`、`INSERT_TABLE_PARAGRAPH_COMMAND`、
`SET_TABLE_CELL_VERTICAL_ALIGNMENT_COMMAND`、`SET_TABLE_ROW_BREAK_INSIDE_COMMAND`，以及
`SET_TABLE_PROPERTIES_COMMAND` / `SET_TABLE_CELL_PROPERTIES_COMMAND` /
`SET_TABLE_ROW_PROPERTIES_COMMAND`（命令名均为 `@soeditor/table/` 前缀）。属性命令接收打开
会话时捕获的目标回执，回执过期即拒绝。`$getTableEditingState()` 在 read/update 中返回当前表格
行列数、选区规模、行高、持久列宽、合并/拆分可用性与垂直对齐，不含 LexicalNode。

## DOM 默认视图

Controls/Resize Extension 只注册命令与共享计划；DOM 视图由宿主显式挂载到编辑根之外、
已连接且同 document 的容器：

```ts
import {
  mountTableControlsDom,
  mountTableResizeDom,
} from "@soeditor/table/ui/dom";

const unmountControls = mountTableControlsDom(editor, {
  container: overlayRoot,
});
const unmountResize = mountTableResizeDom(editor, { container: overlayRoot });
```

视图从已安装的 Extension 读取计划；同一 editor 的同类视图不能重复挂载。卸载视图不撤销命令。
Canvas Surface 自行消费同一计划，不依赖 DOM 挂载。

## 悬浮工具栏

`createTableToolbarController(editor, { isEnabled, isAuthoringEnabled })` 提供只读动作快照与
`execute(snapshot, action)` / `applyProperties(snapshot, action)`；宿主用
[`@soeditor/toolbar`](../soeditor-toolbar/README.md) 的共享悬浮 UI 呈现，`readTableToolbarAnchor`
给出当前可见表格片段的锚点，`mountTableAuthoringDom(editor, toolbar.authoring, options)` 挂载属性
面板。只读或输入法组合期间不显示工具栏。键盘与焦点管理见[工具栏文档](../soeditor-toolbar/README.md)。

## 剪贴板与 HTML

TableSelection 复制同时写入 Lexical JSON（无损）、纯字符串编码的 HTML 与 TSV。剪切与
“清空单元格”共用同一语义：清空段落内容但保留段落格式，移除其他块，至少保留一个段落；未显示
隐藏行时不清除隐藏内容。行名称/可见性与边框经 `data-soeditor-table-*` 属性在 HTML 导入导出中
往返。

## 验证

```bash
pnpm --filter @soeditor/table typecheck
pnpm --filter @soeditor/table test
pnpm --filter @soeditor/table test:browser   # DOM/Canvas parity 矩阵
pnpm --filter @soeditor/table build
```
