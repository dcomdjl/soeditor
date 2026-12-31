# Canvas 字体和 WASM

[示例](../apps/examples/src/basic-canvas.ts)通过 Vite 的 `?url` 导入 CanvasKit WASM、Roboto 和 Noto Sans SC 的 WOFF2 文件。构建时资源写入站点，浏览器从本站加载。基础 DOM 示例不请求 WASM。

1. 按实际语言准备字体，保证字重、字形和字体名称与资源一致。
2. 用 `fetch` 读取字体，检查 HTTP 状态，并将字节传入 `createCanvasKitGraphicsProvider`。
3. 用 `locateFile` 指定 WASM 地址。服务器应按 `application/wasm` 提供该文件。
4. 将字体族按优先顺序传入 `textStyle.fontFamilies`。默认缺字会产生排版错误，宿主可以补充字体并调用 `surface.refresh()`。

基础示例只带常规字重。富文本示例在首次挂载 Canvas 时另外加载 [Roboto 粗体、斜体、粗斜体，Noto Sans SC 粗体和列表符号](../apps/examples/src/rich-fonts.ts)。中文没有单独的斜体字形。示例字体不能覆盖所有汉字、表情或文字系统。使用第三方字体时核对许可和分发要求。接口见 [CanvasKit](../packages/soeditor-canvaskit/README.md)。
