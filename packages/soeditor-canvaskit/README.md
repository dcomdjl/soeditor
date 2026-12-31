# `@soeditor/canvaskit`

使用 CanvasKit WASM 和 SkParagraph 排版、测量并绘制 Canvas 文字。应用提供 WASM 地址和字体文件。

## 使用

### Provider injection

```ts
import { createCanvasKitGraphicsProvider } from "@soeditor/canvaskit";

const provider = await createCanvasKitGraphicsProvider({
  locateFile(file) {
    return file.endsWith(".wasm") ? canvasKitWasmUrl : file;
  },
  fonts: [
    {
      id: "body-regular-v1",
      family: "Body",
      bytes: fontBytes,
      style: { weight: 400, width: "normal", slant: "upright" },
    },
  ],
});

// 在所有使用该 provider 的 Canvas Surface 都已关闭后释放字体 registry。
provider.dispose();
```

应用负责 WASM URL、font bytes、fetch/CORS/cache/SSR/Worker 策略。本包禁止猜测 Vite base、CDN
地址或系统字体。

## 公共入口与限制

- `@soeditor/canvaskit` 提供图形后端。`locateFile` 在同一 JavaScript 环境首次初始化时生效。
- 可通过 `appendFonts()` 追加字体资源。已注册字体不能覆盖或移除。释放所有使用该后端的 Surface 后，再释放 provider。
- 同族同样式的追加分片按注册顺序参与字形回退。后端保留字体字节，在新字体集合完整注册后一次切换版本。批量追加可减少重复构建开销。
- `createOnDemandFontLoader()` 根据宿主提供的字符范围和段落需求加载分片。并发请求共享下载，各自返回受影响的段落键。宿主负责触发重新布局，Canvas Surface 不会自动请求分片。
- 缺字时默认抛出 `ParagraphLayoutError`。显式设置 `unresolvedCodepointPolicy: "report"` 时，可读取段落的 `unresolvedCodepoints` 进行诊断。
- `@soeditor/canvaskit/testing` 提供固定字体和确定性测试资源。生产应用通过 provider 注入所需字体。
- 向 `VectorSurface` 绘制时，后端从同一原生 Paragraph 读取字形位置、已匹配的字体和原文簇。
  它会还原私有断行标记，释放临时 Typeface 引用。来源不明的簇及过期字体版本拒绝输出。
- 全部文本位置以 UTF-16 为单位。Canvas 的文字断行与字形几何来自 SkParagraph；浏览器和 SkParagraph 的复杂文字呈现可能不同。

排版契约与字体度量见 [文字后端规范](../../docs/architecture.md)。

## Validation

```bash
pnpm --filter @soeditor/canvaskit typecheck
pnpm --filter @soeditor/canvaskit test
pnpm --filter @soeditor/canvaskit build
```
