# `@soeditor/surface-dom`

在页面中挂载 Lexical 原生编辑区。浏览器与 Lexical 处理正文、选区、剪贴板和输入法，Surface 管理挂载与浏览器兼容。

## 使用

### Attach

见 [最小 DOM 接入](../../README.md#最小-dom-接入)。`attachDomSurface()` 接收已经挂到页面的空根元素，并设置编辑属性。关闭 Surface 后，根元素的原有属性会恢复。

## 扩展入口

`@soeditor/surface-dom` 提供 `attachDomSurface()`。`@soeditor/surface-dom/extension` 提供行内光标与装饰接口，完整约定见 [光标与选区合同](../../docs/architecture.md) 和 [行内呈现扩展](../../docs/extensions.md)。

- `registerDomInlineCaretPolicy()` 可声明控件、可编辑或只读内容。只读限制作用于字段内容，字段外的正文仍可编辑。
- `nodeSelection: "whole"` 声明完整对象选区；如需方向键整选遍历，另设 `ownerSelection: "whole"`。
- `contentNavigation: "text"` 使用原生文字几何导航。`textInput: "controlled"` 将已提交的文字交给 Lexical 标准输入命令，实现字段验证。
- `compositionScope: "owner"` 限制输入法替换在同一值域内。`validateTextContent()` 校验正式提交，组合草稿由 Lexical 管理。

## Caret geometry diagnostics

在 attach DOM Surface 之前显式设置下列开关后，DOM Surface 会从当前 collapsed Lexical point 对应的
native Range，或 Surface-owned boundary indicator 输出 caret client rect（开关只在 attach 时读取一次；
关闭状态下不挂载任何诊断监听，开启后需重新 attach 才生效）：

```js
globalThis.__SOEDITOR_CARET_DEBUG__ = true;
```

日志前缀为 `[soeditor:caret]`、`surface` 为 `dom`，只包含逻辑 key/offset/type、native offset、focus
状态和 client CSS geometry；重复 editor update/selectionchange/scroll 会按最终快照去重。执行
`delete globalThis.__SOEDITOR_CARET_DEBUG__`：已挂载的 tracker 随即静默，下次 attach 时不再安装诊断监听。日志不包含正文或 composition data，也不会接管
native selection。

## Validation

```bash
pnpm --filter @soeditor/surface-dom typecheck
pnpm --filter @soeditor/surface-dom test
pnpm --filter @soeditor/surface-dom build
pnpm --filter @soeditor/surface-dom test:browser
```

引擎选择与安装见 [浏览器测试环境](../../docs/browser-testing.md)。
