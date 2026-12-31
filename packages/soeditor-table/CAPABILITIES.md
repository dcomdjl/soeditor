# `@soeditor/table` 能力矩阵

## Surface 能力

| 能力                                  | 组合                            | DOM Surface                    | Canvas Surface                             |
| ------------------------------------- | ------------------------------- | ------------------------------ | ------------------------------------------ |
| Table/Row/Cell JSON                   | `TableExtension`                | 官方 Lexical                   | 同一 EditorState                           |
| 基础 cell 文本编辑                    | `TableExtension` + 对应 Surface | 官方 DOM/IME                   | 真实 child source + Canvas input bridge    |
| colSpan / rowSpan                     | Canvas 需 Canvas 插件           | 官方 table layout              | span-aware block-grid                      |
| header / striping / background        | Canvas 需 Canvas 插件           | shared presentation plan → CSS | shared presentation plan → grid chrome     |
| 整表/单元格边框与冲突裁决             | `TableExtension`                | 逻辑边框计划 → 每格 inset 边   | 同一计划输入 → Kernel collapsed border     |
| 表格对齐（居中/右）                   | `TableExtension`                | Lexical `tableAlignment` class | block-grid `alignment`（溢出时 start）     |
| 显示隐藏行                            | `showHiddenRows` signal         | muted 文字 + 隐藏行色边框      | 同一画法                                   |
| header 字重                           | `TableExtension`                | shared plan                    | 同值进入 SkParagraph glyph style           |
| nested table 读取                     | 基础 + Canvas 插件              | 支持                           | nested block-grid / deepest hit            |
| nested table 创建                     | Nested 插件                     | 实验性，需显式启用             | 同一 Lexical graph                         |
| cell RangeSelection                   | 基础 + Canvas 插件              | 官方                           | 真实 TextNode source                       |
| 跨 cell TableSelection                | Canvas 插件                     | 官方 TableObserver             | 官方 TableSelection + grid selection paint |
| clipboard                             | Editing 插件                    | Lexical JSON / HTML / TSV      | 同一 command 与 codec                      |
| Tab / Shift+Tab                       | Editing 插件                    | Surface-neutral handler        | 同一 handler                               |
| 末格 Tab 增行                         | Editing 插件                    | 支持                           | 支持                                       |
| 插删行列                              | Editing 插件                    | commands                       | 同一 commands                              |
| merge / unmerge                       | Editing 插件                    | commands                       | 同一 commands                              |
| 未持久化列宽 auto-fit                 | `TableExtension`                | fixed-table + wrapper fit      | generic block-grid fit-available           |
| Controls append                       | Controls + Editing              | DOM portal                     | Surface-owned DOM overlay                  |
| Controls reorder                      | Controls + Editing              | pointer / Alt+Arrow            | generic Canvas overlay → product command   |
| persistent column widths / row height | Resize 插件                     | 官方 node state                | 同一官方 node state                        |
| pointer resize                        | Resize；Canvas 另需 Canvas 插件 | shared plan + DOM geometry     | shared plan → Canvas DTO                   |
| undo / redo                           | history + mutation plugin       | Lexical history                | 同一 history                               |
| row `breakInside` JSON/history        | Editing 插件                    | 同一 NodeState                 | Kernel 使用显式 row policy                 |
| row/cell fragmentation                | Canvas 插件                     | 宿主 DOM layout                | Table intent + Render Kernel               |
| repeated leading header               | Canvas 插件 + config            | 宿主 DOM layout                | source-backed continuation prefix          |
| accessibility                         | `TableExtension`                | 原生 table 语义                | 不声明逐 cell semantic accessibility       |

### 工具栏状态与垂直对齐

可选 `plugins/toolbar` 控制器与 `ui/dom` 表格锚点帮助宿主共享工具栏组合下列正式能力：行列
插删、合并/还原合并、清空多格、表格前后段落、删除整表，以及现有 Authoring 属性与批量序列。
DOM/Canvas 共用动作状态与回执，定位分别消费 reconciled DOM 和 Accepted Surface 几何。
可独立使用自定义 UI；不安装该入口不会自动挂载视图。普通格任意分成指定行列、整表拖动和 JSON
编辑不在此工具栏范围内。尺寸通过 Resize 插件调整。

Editing 入口公开只读 `$getTableEditingState()` 与 `SET_TABLE_CELL_VERTICAL_ALIGNMENT_COMMAND`。
状态复用 live command context，准确区分普通光标、多格 TableSelection、已合并单元格及跨表格
无效选区；垂直对齐对所选 direct cells 生效，DOM 和 Canvas 消费同一 TableCellNode 值。

## 配置能力

`TableConfig`：

| 字段                     | Owner              | DOM                               | Canvas                                     |
| ------------------------ | ------------------ | --------------------------------- | ------------------------------------------ |
| `columnSizing`           | layout policy      | `auto` wrapper / fixed fallback   | `fit-available` / fixed block-grid         |
| `defaultColumnWidth`     | layout policy      | preferred/fixed fallback          | preferred/fixed tracks                     |
| `minimumAutoColumnWidth` | layout policy      | auto/materialized sibling minimum | fit-available/materialized sibling minimum |
| `minimumColumnWidth`     | layout policy      | active resize track minimum       | active resize track minimum                |
| `minimumRowHeight`       | layout policy      | CSS minimum / resize validation   | grid minimum / resize validation           |
| `cellPadding`            | layout policy      | cell padding                      | block-grid cell padding                    |
| `minimumLineHeight`      | structural minimum | min block size                    | block-grid structural minimum              |
| `headerFontWeight`       | presentation       | CSS font weight                   | SkParagraph text style                     |
| `repeatedHeaderRows`     | fragmentation      | 无物理页语义                      | `none` / `repeat-leading`                  |
| `visualTheme`            | presentation       | CSS compiler                      | typed Canvas plans                         |

已删除的旧输入：

- `lineHeight` compatibility alias；
- 未有真实双 Surface adopter 的 `visualTheme.radius` / `visualTheme.shadow`；
- 冻结行/列（`tableFrozenColumn/Row` theme class 与 sticky CSS）；
- 包根对 `@lexical/table` 的转导出、`toTableDomCssVariables`、`normalizeTableVisualTheme`。

`visualTheme` 新增必填 `hiddenRow`。宿主门改为 Lexical signal，由 Extension 自行订阅刷新；
`refreshTablePresentation` / `$refreshTablePresentation` 已删除。

## 结构与派生能力

### Live topology

`LiveTableTopology`（`$readTableTopology` / `$resolveTableTopology`）提供直属行/单元格、table map
与 `placementByKey`，只在 Lexical read/update 内使用；结构不变量由 RootNode transform 断言一次。

### Structure snapshot

`TableStructureSnapshot` 是所有 read-only product compiler 的共同输入：

- Canvas grid；
- DOM geometry；
- Controls；
- Resize；
- fragmentation。

它不包含 cell 正文和 live LexicalNode。

## Interaction plans

### Column sizing

`TableColumnSizingPlan` 是 Surface-neutral immutable plan：

- `TableNode.colWidths === undefined` 且 `columnSizing:auto` 时，输出 preferred widths +
  `minimumAutoColumnWidth` 的 `fit-available` intent；
- `colWidths` 一旦存在，输出 fixed plan，持久 width 始终优先；
- auto resolved widths 不进入 EditorState；
- 首次正式 resize materialize 当前 resolved tracks；未拖动 tracks 保留 auto minimum，active track 执行 explicit minimum；
- auto tracks 到达 minimum 后才整体 overflow；explicit resize 仍允许超出 page/flow inline size。

Canvas 的 fitting 由 Render Kernel 在真实 available inline size 已知后解析。Nested auto grid 对父级只
暴露 structural minimum，不把当前 fitted width 当成父 track minimum。DOM 使用 wrapper transient
标记 + `table-layout:fixed` 编译同一语义，不读取 DOM measurement 生成 product plan。

### Controls

`TableControlsPlan` 是 Surface-neutral immutable plan：

- rail size/gap；
- add button size；
- drag threshold；
- semantic presentation style。

DOM 直接消费；Canvas 只在 `src/canvas/compile-controls.ts` 编译 `CanvasBlockGridControlsConfig`。

### Resize

`TableResizePlan` 是 Surface-neutral immutable plan：

- column active/materialized minimum 与 row minimum；
- 6px handle hit size；
- 2px guide；
- guide color。

column plan 不声明 `available-inline-size` total width 上限。Table 可以显式扩宽到 page/flow
inline size 之外；overflow 分别由 DOM wrapper 和 Canvas Surface scroll space 承载。

Canvas resize pointerdown 锁定 accepted geometry 与 client→source scale；之后 move/up 可离开 grid
hit region，最右边界在 viewport edge 时仍能继续向外拖，zoom 下 delta 仍为 source-space。

## DOM runtime 能力

Controls/Resize 共用：

- `TableDomGeometrySnapshot`；
- `measureTableDomGeometryFrame()`；
- geometry scheduler；
- viewport invalidation；
- pointer capture primitive；
- editor-scoped `TableDomGestureArbiter`。

DOM geometry 仅用于 DOM transient UI，不是 Canvas input；只使用确定来源，对不上时视图撤下，
不估算轨道。

`TableDomGestureArbiter` 保证 resize/reorder 不能同时持有同一 editor 的持久 pointer 手势。

## Clipboard 能力

支持：

- lossless Lexical JSON MIME；
- rectangular HTML fallback；
- TSV plain text；
- readonly copy；
- partial/full TableSelection cut。

HTML fallback 由纯 data snapshot + pure string codec 生成，不依赖浏览器 Document。

## Fragmentation

`TableFragmentationIntent` 是唯一产品输出：

| Slice                    | 内容                                 | Consumer             |
| ------------------------ | ------------------------------------ | -------------------- |
| `rowFragmentation`       | 每个 logical row 的 `auto` / `avoid` | Canvas → Kernel      |
| `continuationPrefixRows` | 可选重复 leading header 行范围       | Canvas → Kernel      |
| `cells`                  | breakInside / min units / cut edges  | Canvas grid compiler |

普通行缺省 `auto`，header 样式不改变分页资格。Editing 的 `SET_TABLE_ROW_BREAK_INSIDE_COMMAND`
将显式偏好存到官方 RowNode 的 NodeState，支持 JSON / undo / redo；只接受 live direct row，
readonly、composition、陈旧目标或非法 payload 均拒绝 mutation。`avoid` 是容量允许时的整体偏好，
不是超高行禁止续排的绝对约束。

Kernel 各 cell 独立消费完整文字行、结构 unit 和 nested grid fragment，再确定物理行片段高度、
垂直对齐、chrome 和 source occurrences。异字号、异行高、middle/bottom 对齐不要求公共水平切线。
nested 使用同一递归 fragmenter，重复 header 先扣除容量；不隐含 oversized-only keep。

内部 structural fingerprint 包含 row policy，只生成稳定 continuation identity，不 materialize proof tree。
Table 不计算 page/pixel break，不保存 cell continuation，不用 DOM measurement 决定分页，
也不通过复制正文或 display-list 重画模拟 repeated header。

## Nested table

- parent snapshot 只保存 nearest nested keys；
- parent intent compiler 只递归求 nested fingerprint；
- inner table 只在自己的 adapter projection 时生成自己的 intent；
- outer grid descriptor 不认领 inner cell source；
- DOM geometry 只取 direct table tracks；
- resize/reorder target 锁定 nearest direct table。

## Compatibility

当编辑根卸载时，[仓库的 Lexical Table 补丁](../../patches/README.md)负责清理表格监听器。
表格 HTML 导入和粘贴使用[同一组转换规则](./src/presentation/dom/html-import.ts)。由于当前
`@lexical/clipboard` 默认通过 `$generateNodesFromDOM` 粘贴 HTML，转换规则同时注册到
`DOMImportExtension` 和 `importDOM`，避免粘贴后隐藏行意外显示。

## 验证范围

Package gate：

```bash
pnpm --filter @soeditor/table typecheck
pnpm --filter @soeditor/table test
pnpm --filter @soeditor/table test:browser
pnpm --filter @soeditor/table build
```

`test` 当前同时覆盖：

- live topology / structure snapshot；
- config / presentation；
- auto-fit / explicit column sizing / nested structural minimum；
- commands / history / clipboard；
- Canvas grid / nested / selection / IME；
- DOM/Canvas controls 与 resize；
- fragmentation / repeated header / rowSpan continuation；
- DOM gesture arbitration；
- package architecture boundaries。

`test:browser` 运行 DOM/Canvas parity 矩阵（当前在 Chromium 验证）；Firefox / WebKit 未验证。
仓库级 browser conformance 继续负责真实 pointer/DOM Surface 行为。
