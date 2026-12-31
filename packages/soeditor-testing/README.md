# `@soeditor/testing`

跨 DOM 与 Canvas 的测试工具，提供固定字体、装配帮助、布局快照和浏览器一致性验证。仅作为测试依赖使用。

## 使用

从 `@soeditor/testing` 导入测试工具。

```ts
import {
  applyCompositionDraftWithGraphicsForTest,
  createTestEditor,
  layoutEditorStateForTest,
  layoutEditorStateWithGraphicsForTest,
  createCanvasKitParityGraphicsProviderForTest,
} from "@soeditor/testing";
```

## Validation

```bash
pnpm --filter @soeditor/testing typecheck
pnpm --filter @soeditor/testing test
pnpm --filter @soeditor/testing test:browser
pnpm --filter @soeditor/testing build
```

固定字体 browser provider 可通过 `mixedScriptFontBytes` 加载已校验 hash 的 Noto Sans SC fixture。
中文输入法测试必须同时把 `CANVAS_PARITY_MIXED_SCRIPT_FONT_FAMILY` 声明到 `fontFamilies`；默认
Roboto-only parity profile 保持不变，不能依赖缺字失败或系统字体来完成中文提交。
