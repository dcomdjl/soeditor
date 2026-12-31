# Soeditor

[表格文档](https://dcomdjl.github.io/soeditor/?example=table) · [分页文档](https://dcomdjl.github.io/soeditor/?example=pages) · [富文本编辑器](https://dcomdjl.github.io/soeditor/?example=rich) · [English](./README.en.md) · [开发文档](./docs/README.md)

基于 Lexical 的文档编辑框架。在 DOM 与 Canvas 之间切换时，正文、逻辑选区和撤销历史由同一个编辑器保留。Canvas 使用 CanvasKit 和 SkParagraph 排版与绘制文字。

本仓库的内核、示例和测试采用 [Apache-2.0](./LICENSE) 许可证。目前提供源码预览，尚未发布到 npm。

[![跨页编辑春日市集展位表](./docs/example.png)](https://dcomdjl.github.io/soeditor/?example=table)

打开[表格文档](https://dcomdjl.github.io/soeditor/?example=table)，拖选相邻单元格，试试填色、合并和撤销。滚动到第二页修改重复表头，再切换到 DOM 查看原表头。

## 快速开始

使用 Node.js 22.12 或更高版本和 pnpm 12.23.0。在仓库根目录执行以下命令。

```sh
git clone https://github.com/dcomdjl/soeditor.git
cd soeditor
pnpm install --frozen-lockfile
pnpm dev
```

打开终端显示的地址。在第一段选中“你好”，点击编辑区右上角的 **Canvas**，输入“再见”。再切回 **DOM** 并点击撤销。展开下方的“查看文档 JSON”可检查正文变化。

| 示例         | 地址                                                           | 代码                                                           |
| ------------ | -------------------------------------------------------------- | -------------------------------------------------------------- |
| 表格文档     | [打开示例](https://dcomdjl.github.io/soeditor/?example=table)  | [编辑、缩放、嵌套和重复表头](./apps/examples/src/table.ts)     |
| 分页文档     | [打开示例](https://dcomdjl.github.io/soeditor/?example=pages)  | [装配分页文档、标尺、图片和大纲](./apps/examples/src/paged.ts) |
| 富文本编辑器 | [打开示例](https://dcomdjl.github.io/soeditor/?example=rich)   | [格式、链接、列表与查找替换](./apps/examples/src/rich-text.ts) |
| 双模式切换   | [打开示例](https://dcomdjl.github.io/soeditor/)                | [切换和资源释放](./apps/examples/src/surface-switch.ts)        |
| 基础 DOM     | [打开示例](https://dcomdjl.github.io/soeditor/?example=dom)    | [挂载编辑区](./apps/examples/src/basic-dom.ts)                 |
| 基础 Canvas  | [打开示例](https://dcomdjl.github.io/soeditor/?example=canvas) | [加载字体、WASM 和画布](./apps/examples/src/basic-canvas.ts)   |

用编辑区右上角的 DOM / Canvas 按钮切换模式。切换界面语言会保留正文。刷新页面或打开其他示例会重置文档，离开前可展开下方的 JSON 面板复制内容。

## 最小 DOM 接入

在工作区应用中准备一个空的 `<div id="editor"></div>`，然后执行以下浏览器端代码。

```ts
import { createEditor } from "@soeditor/core";
import { attachDomSurface } from "@soeditor/surface-dom";

const root = document.querySelector<HTMLElement>("#editor");
if (!root) throw new Error("Missing #editor");
const editor = createEditor();
const surface = attachDomSurface(editor, { mode: "dom", root });
await surface.ready;
```

卸载时调用 `surface.dispose()`，等待 `surface.closed` 后再调用 `editor.dispose()`。

## 表格

[表格包](./packages/soeditor-table/README.md) 复用 Lexical 表格节点，提供行列编辑、剪贴板、样式和尺寸调整。嵌套创建需显式启用实验性插件。详见[接入说明](./docs/table-editor.md)和[依赖补丁](./patches/README.md)。

## 分页文档

[Pages](./packages/soeditor-pages/README.md) 将纸张、页边距和页眉页脚保存在逻辑节中。物理页根据内容重新计算。示例同时使用 [Ruler](./packages/soeditor-ruler/README.md)、[Image](./packages/soeditor-image/README.md) 和 [Outline](./packages/soeditor-outline/README.md)。查看[示例正文](./apps/examples/src/page-document.ts)与[接入说明](./docs/paged-editor.md)。

## 富文本扩展

通过 `createEditor({ extensions })` 按需加入 [文字格式](./packages/soeditor-text-format/README.md)、[链接](./packages/soeditor-link/README.md)、[列表](./packages/soeditor-list/README.md)、[双击选词](./packages/soeditor-word-selection/README.md)和[查找替换](./packages/soeditor-search/README.md)。[工具栏](./packages/soeditor-toolbar/README.md)管理选区浮层的定位和焦点。完整装配见[源码](./apps/examples/src/rich-text.ts)。

## Canvas 接入

创建编辑器时加入 `CanvasSurfaceExtension`。用 `createCanvasKitGraphicsProvider` 加载字体及 WASM，再调用 `attachCanvasSurface`。同一编辑器一次只挂载一个编辑区。切换时关闭旧编辑区，保留编辑器实例。

示例包含简体中文和拉丁字体。其他语言可能需要额外字体。两种模式的换行和光标位置可能不同，依赖辅助技术时请优先评估 DOM。详见[能力与限制](./docs/capabilities.md)。

## 开发

[全部 17 个包](./packages/README.md) · [架构与接入](./docs/README.md) · [贡献指南](./CONTRIBUTING.md) · [安全报告](./SECURITY.md) · [第三方声明](./THIRD_PARTY_NOTICES.md)

Copyright 2026 dcomdjl · [版权声明](./NOTICE)
