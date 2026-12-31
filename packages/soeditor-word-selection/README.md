# @soeditor/word-selection

为 DOM 和 Canvas 编辑区提供双击选词。

## 用法

```ts
import { createEditor } from "@soeditor/core";
import { CanvasSurfaceExtension } from "@soeditor/surface-canvas/extension";
import { WordSelectionExtension } from "@soeditor/word-selection";

const editor = createEditor({
  namespace: "app",
  extensions: [CanvasSurfaceExtension, WordSelectionExtension],
});
```

可选配置（通过 `@lexical/extension` 的 `configExtension`）：

```ts
import { configExtension } from "@lexical/extension";
import { WordSelectionExtension } from "@soeditor/word-selection";

const configured = configExtension(WordSelectionExtension, {
  locale: "zh-CN",
  selectTrailingWhitespace: false,
});
```

## 能力概述

- **统一词边界算法**：基于 Unicode UAX #29 (`Intl.Segmenter`) 与 Google Docs 双击规则，默认不选中英文单词尾随空格，支持英文缩写（`don't`）、下划线标识符（`foo_bar`）、小数与千分位数字（`3.14`、`1,000`）、中英文混排、CJK 中文分词、连续空白与标点。
- **跨格式节点无缝选词**：同一段落内相邻的不同样式 `TextNode`（如普通文本 + 加粗文本组成同一个词）会被连续识别，双击可选中完整词；遇到 `LineBreakNode`、`DecoratorNode`、token `TextNode` 或块级边界自动断开。
- **双 Surface 体验一致**：DOM 侧与 Canvas 侧共享同一套词边界模型与 Lexical selection 写入逻辑，保留原子对象选择与只读装饰的交互优先级。

## 公共 API

- `WordSelectionExtension` / `DEFAULT_WORD_SELECTION_CONFIG` / `WordSelectionConfig`
- `SELECT_WORD_AT_POINT_COMMAND` / `SELECT_WORD_AT_SELECTION_COMMAND`
- `$resolveWordRangeAtPoint` / `$selectWordAtPoint` / `$selectWordAtSelection`
- `resolveWordBoundary`
