# Soeditor

基于 Lexical 的文档编辑框架。在 DOM 与 Canvas 之间切换时，正文、逻辑选区和撤销历史由同一个编辑器保留。Canvas 使用 CanvasKit 和 SkParagraph 排版与绘制文字。

Copyright 2026 dcomdjl · [版权声明](./NOTICE)

本仓库的内核、示例和测试采用 [Apache-2.0](./LICENSE) 许可证。当前为源码候选版，尚未发布到 npm。

![在 Canvas 中编辑中英文文档](./docs/example.png)

## 快速开始

使用 Node.js 22.12 或更高版本和 pnpm 12.23.0。在仓库根目录执行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

打开终端显示的地址。在第一段选中“你好”，点击编辑区右上角的 **Canvas**，输入“再见”。再切回 **DOM** 并点击撤销。展开下方的“查看文档 JSON”可检查正文变化。

| 示例        | 地址               | 代码                                                         |
| ----------- | ------------------ | ------------------------------------------------------------ |
| 双模式切换  | `/`                | [切换和资源释放](./apps/examples/src/surface-switch.ts)      |
| 基础 DOM    | `/?example=dom`    | [挂载编辑区](./apps/examples/src/basic-dom.ts)               |
| 基础 Canvas | `/?example=canvas` | [加载字体、WASM 和画布](./apps/examples/src/basic-canvas.ts) |

顶部导航会打开新的示例文档。示例只在内存中编辑，刷新后重置。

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

## Canvas 接入

创建编辑器时加入 `CanvasSurfaceExtension`。用 `createCanvasKitGraphicsProvider` 加载字体及 WASM，再调用 `attachCanvasSurface`。同一编辑器一次只挂载一个编辑区。切换时关闭旧编辑区，保留编辑器实例。

示例包含简体中文和拉丁字体。其他语言可能需要额外字体。两种模式的换行和光标位置可能不同，依赖辅助技术时请优先评估 DOM。详见[能力与限制](./docs/capabilities.md)。

## 开发

[六个基础包](./packages/README.md) · [架构与接入](./docs/README.md) · [贡献指南](./CONTRIBUTING.md) · [安全报告](./SECURITY.md) · [第三方声明](./THIRD_PARTY_NOTICES.md)
