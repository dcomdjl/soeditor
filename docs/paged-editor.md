# 分页文档接入

[运行示例](https://dcomdjl.github.io/soeditor/?example=pages) · [示例正文](../apps/examples/src/page-document.ts) · [宿主交互](../apps/examples/src/paged.ts)

## 建立逻辑节

创建编辑器时加入 `CanvasSurfaceExtension` 和 `PagesExtension`。新建 `$createPageSectionNode({ format: { size: "A4" } })`，把段落或标题放进节正文。使用 `$getPageHeader` 和 `$getPageFooter` 填入页眉页脚。正文根包含节时，所有根级子节点都应是节。

Canvas 根据内容、纸张和边距计算物理页。用 `registerPagesLayoutSummaryListener` 读取最近一次生效的布局，卸载时取消订阅。DOM 按逻辑节连续排版，页码字段显示为标签。缩放与视口位置不写入文档。

## 编辑和导航

- 纸张和边距下拉框应用于整份文档。标尺修改选区所在节或段落。点击标尺控点后可用方向键微调。垂直标尺只在 Canvas 中显示。宽度不超过 720 像素时标尺隐藏，可用边距预设调整纸面。
- 把光标放在正文中，使用分页符换页，或使用分节符创建新的逻辑节。双击页眉或页脚即可编辑，按 Esc 返回正文。
- `getOutlineOutput(editor)` 提供标题和当前路径。点击大纲先调用 `navigateTo` 设置逻辑选区，再通过 `SCROLL_CANVAS_SOURCE_INTO_VIEW_COMMAND` 定位尚未出现在视口的标题。DOM 使用该标题对应的元素滚动。

## 图片与资源

示例装配 `ImageExtension` 和 `ImageResizePluginExtension`。单击图片后拖动控点调整大小，松开时提交一次修改。默认海岸插图为项目原创 SVG。

本地文件选择器接受 PNG、JPEG 和 WebP，检查文件类型、签名、解码结果和尺寸，文件上限 8 MiB，最长边 4096 像素。示例不上传文件。当前会话使用对象 URL 支持撤销和重做，退出时释放资源。复制 JSON 不会复制图片字节。持久化接入应由宿主管理资源标识、存储与读取权限。

[Pages](../packages/soeditor-pages/README.md) · [Ruler](../packages/soeditor-ruler/README.md) · [Image](../packages/soeditor-image/README.md) · [Outline](../packages/soeditor-outline/README.md)
