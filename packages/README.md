# 基础包

| 包                                                              | 用途                                         |
| --------------------------------------------------------------- | -------------------------------------------- |
| [@soeditor/core](./soeditor-core/README.md)                     | 创建 Lexical 编辑器，管理挂载与释放          |
| [@soeditor/surface-dom](./soeditor-surface-dom/README.md)       | 浏览器原生编辑区                             |
| [@soeditor/surface-canvas](./soeditor-surface-canvas/README.md) | Canvas 绘制、输入与选区                      |
| [@soeditor/render-kernel](./soeditor-render-kernel/README.md)   | 计算布局、分片与绘制指令                     |
| [@soeditor/canvaskit](./soeditor-canvaskit/README.md)           | 通过 CanvasKit 和 SkParagraph 排版与绘制文字 |
| [@soeditor/testing](./soeditor-testing/README.md)               | 跨模式测试与固定字体，仅用于测试             |

## 富文本扩展

| 包                                                              | 用途                                 |
| --------------------------------------------------------------- | ------------------------------------ |
| [@soeditor/text-format](./soeditor-text-format/README.md)       | 粗体、斜体、下划线与选区格式         |
| [@soeditor/link](./soeditor-link/README.md)                     | 链接节点、地址校验、更新与移除       |
| [@soeditor/list](./soeditor-list/README.md)                     | 项目列表、编号列表与待办列表         |
| [@soeditor/word-selection](./soeditor-word-selection/README.md) | 双击选词与词边界                     |
| [@soeditor/search](./soeditor-search/README.md)                 | 查找、高亮与替换                     |
| [@soeditor/toolbar](./soeditor-toolbar/README.md)               | 选区浮动工具栏的定位、焦点和键盘操作 |

## 表格

| 包                                            | 用途                                             |
| --------------------------------------------- | ------------------------------------------------ |
| [@soeditor/table](./soeditor-table/README.md) | 单元格选区、行列编辑、合并、缩放、嵌套与跨页表头 |

## 分页文档

| 包                                                | 用途                           |
| ------------------------------------------------- | ------------------------------ |
| [@soeditor/pages](./soeditor-pages/README.md)     | 纸张、节、页眉页脚、页码与分页 |
| [@soeditor/ruler](./soeditor-ruler/README.md)     | 页边距、段落缩进和交互式标尺   |
| [@soeditor/image](./soeditor-image/README.md)     | 图片插入、缩放、环绕和图注     |
| [@soeditor/outline](./soeditor-outline/README.md) | 标题树、导航和章节操作         |
