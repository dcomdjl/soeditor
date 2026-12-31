# `@soeditor/render-kernel`

将渲染投影编译为结构布局、分片和绘制指令，供 Surface 与图形后端使用。

## Public entry

本包只有一个入口 `@soeditor/render-kernel`。入口只做显式具名导出，不使用 `export *`；新增运行时导出需要有包外的生产调用方。[现有测试专用导出](../../tests/kernel-test-exports.mjs)仅供测试使用。

通过 `@soeditor/surface-canvas/extension` 描述节点的显示和布局方式，Canvas 编辑区会调用内核完成排版。

## Pipeline

```text
typed projection
      |
      v
projection unit compile / intrinsic
      |
      v
layout
      |
      v
fragment / compose
      |
      v
scene
      |
      v
display-list compile
```

Canvas Surface 运行输入与绘制流程，调用本包计算结构布局、分片、场景和绘制指令。应用调用 Surface；产品扩展通过 Canvas authoring SPI 声明节点和编排。

## Text and font contracts

所有文字 offset 统一为 UTF-16。`TextIndexMap` 只校验 code-point 边界并提供 grapheme snapping；
不预先创建未被当前文字后端使用的 UTF-8 双向索引。样式 run 边界通过
`assertCodePointBoundary()` 校验，不能切开 surrogate pair。

布局通过图形后端的 `createParagraph()` 排版文字，并用 `fontRevision` 区分字体集合版本。

所有 paragraph backend 都必须提供 visual caret neighbor、source-line rects 和 intrinsic widths，
缺少能力的 provider 会在布局边界被拒绝。测试 provider 使用同一完整合同。

Source range 必须显式提供 `sourceStart`、`sourceEnd` 与 `mapping`，visual offset 不隐含 source
offset。Scene 将矩形 placement 的完整 measured line coverage 和独立 fragment receipt 编译到同一
source occurrence 索引；逻辑查询只接受当前 source identity 与 range 证明，不从裸几何点猜测源归属。
空正文段落显式发布所属 element 的零长度 source range，保留首次输入与空段落的合法插入位置。

`VectorSurface` 与 `RasterSurface` 复用非文字图元合同。`VectorGlyphRun` 只在文字后端执行时产生，
不参与结构布局、文字测量或 Display List 持久化。圆角路径和图片适配几何由各输出后端共享。

## 几何约定

文字后端按 `ParagraphArtifact.lineMetricResolution` 返回实际度量。布局使用段落的结构行高；超出行框的字形区域用于绘制与裁剪。字体、行度量与几何合同见 [渲染架构](../../docs/architecture.md)。

### 结构容器盒

`CanvasBlockContainer.boxStyle` 声明矩形的 margin、border、padding、background 与
clip。后代按容器 content box 宽度执行正常 SkParagraph 布局，容器本身不生成文字、
placeholder 或 caret。没有 `boxStyle` 的透明结构容器继续保留现有的结构缩进语义。

分页时每个分片独立绘制其边框和背景，后代沿用 SkParagraph 的文字几何。

### 网格单元格复用

当 flow 直属的 `block-grid` 发生正式编辑时，Surface 仍投影当前子树。若 flow 的宽度、字体版本和
排版配置不变，Kernel 可复用上次已接受的单元格内部布局。复用要求单元格未被标脏，容器路径、
列宽、内边距、行高、文字样式与后代投影一致。Surface 通过原段落资源池保留引用。行高分配、
跨行约束和单元格位置仍根据本轮内容计算，分页使用更新后的网格。

### 值区软换行意图

通用 `CanvasTextStyle.wordBreak` / `TextStyleSpec.wordBreak` 接受 `normal / break-all`，属于
参与 paragraph fingerprint 的文字排版属性。Projection snapshot 校验枚举并保留它，真实值和
空值占位可通过 `contentTextStyle` 继承；普通装饰继续使用外层 text style。独立 inline formatting
context 的固有尺寸探测和内部排版消费同一规则，不改变外层整体参与行内排版的语义。
`break-all` 声明合法字符边界上的额外软断行机会，实际 shaping cluster 和 Unicode 断行由 backend
负责；它不赋予 Kernel 自行测量、拆分字形或向正文插入字符的权限。

## Validation

公共 `parseCanvasColor()` 将与 `normalizeCanvasColorToken()` 相同的受控颜色值转换为
backend-neutral RGBA。SkParagraph 和 PDF 等导出适配器复用同一颜色转换，不读取 DOM/CSS。

```bash
pnpm --filter @soeditor/render-kernel typecheck
pnpm --filter @soeditor/render-kernel test
pnpm --filter @soeditor/render-kernel build
```
