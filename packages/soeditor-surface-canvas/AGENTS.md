# `@soeditor/surface-canvas` 开发规范

- 本包是 Canvas Surface runtime 与 Canvas 产品 authoring SPI 的唯一 owner。
- Lexical 是正文与逻辑 selection 唯一真相；Accepted Presentation 只是可丢弃派生。
- Render Kernel 只被单向调用；不得把 viewport/input/selection/gesture 状态传入 kernel 成为第二权威。
- 产品 contribution 只声明 intent/typed projection，不直接调用 kernel internal algorithm。
- inline pointer 只把 Accepted SkParagraph geometry 编译为 semantic hit receipt；最终 content/owner intent
  必须消费 Render Kernel shared reducer，禁止 `ownerSelectionKey` 在 reducer 前抢占。
- CanvasKit native handle 不得进入产品 extension contract。
- `CanvasInlinePresentation`（`decorations` / `textStyle` / `chromeStyle`）只允许在投影阶段叠加可丢弃展示样式与纯绘制层 `textLineMarks` / 边框，不得替换原节点 adapter、改动正文 source map 或引入布局偏移。
