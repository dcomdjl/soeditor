# 表格文档接入

[运行示例](https://dcomdjl.github.io/soeditor/?example=table) · [示例源码](../apps/examples/src/table.ts) · [能力矩阵](../packages/soeditor-table/CAPABILITIES.md)

表格由 `@lexical/table` 的节点和选区表示。`@soeditor/table` 提供配置、编辑命令和两种编辑区的呈现。工作区使用 [Lexical Table 0.54.0 补丁](../patches/README.md)，安装仓库依赖时自动应用。

## 从现有编辑器接入

1. 在创建编辑器时注册 `TableExtension`。需要行列插删、合并拆分和多格剪贴板行为时加入 `TableEditingPluginExtension`。
2. 使用 Canvas 时加入 `CanvasSurfaceExtension` 和 `TableCanvasPluginExtension`。需要行列控件或拖动边线时，分别加入 `TableControlsPluginExtension`、`TableResizePluginExtension`。
3. 按需引入表格和对应插件的样式。DOM 模式在编辑根外挂载 `mountTableControlsDom` 和 `mountTableResizeDom`，退出该模式时释放它们。Canvas 自行绘制行列控件。
4. 使用 `createTableToolbarController` 读取当前表格的操作状态。执行命令时传入当前快照，过期的选区或属性目标会被拒绝。表格控制器和视图都需要在应用卸载时释放。

## 试用示例

- 拖选相邻单元格，使用「表格工具」填色、合并或取消合并。取消合并会保留首格中的内容。窄屏下点击「表格工具」展开侧栏。
- 拖动行列边界调整尺寸。用「自动列宽」清除整表固定列宽，用「自动行高」恢复当前行。拖动预览不写入文档。
- 复制多格后先选中目标区域再粘贴。复制提供 Lexical JSON、HTML 和制表符分隔的纯文本。不同剪贴板来源能保留的格式不同。
- 在普通正文光标处插入 2 × 2 表格。在单元格内使用同一个按钮会创建嵌套表格。示例显式启用了实验性的 `NestedTablePluginExtension`，基础配置默认关闭嵌套创建。启用后，在单元格的文本光标处粘贴整表也可能产生嵌套。

## 跨页和重复表头

使用 [Pages](./paged-editor.md) 时，将表格放进逻辑节，设置 `repeatedHeaderRows: "repeat-leading"` 让 Canvas 在后续物理页显示连续的起始表头行。重复表头映射到原单元格，在第二页修改标题后切回 DOM，只会看到一份已修改的表头。DOM 按连续文档显示。

超长单元格和跨行合并受可用页高、行分割策略和最小内容高度限制。使用 `getPagesLayoutSummary` 读取总页数。Canvas 不提供逐单元格的原生辅助技术语义。
