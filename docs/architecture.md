# 架构与生命周期

Lexical 的 EditorState 保存正文与逻辑选区。两个编辑区通过同一个 Lexical editor 处理命令和历史。Canvas 的布局和绘制结果可以随时丢弃，不能反向作为文档状态。

## 包边界

- Core 负责组装编辑器和管理挂载。每个编辑器只允许一个活跃的 Surface。
- DOM 使用浏览器的编辑区、选区与文字布局。它只复用 Render Kernel 的少量与平台无关的交互算法。
- Canvas 将正文投影为渲染结构。Render Kernel 计算布局、分片、场景和绘制指令。Canvas 运行时处理键盘、输入法、视口与绘制。
- CanvasKit 实现图形后端。文字塑形、换行、点击定位、光标几何与字形绘制都使用 SkParagraph。
- Testing 提供跨模式测试装配，应用不依赖它。

## 切换编辑方式

[示例实现](../apps/examples/src/surface-switch.ts)先准备字体和 WASM，加载失败时保留原编辑区。输入法组合期间暂停切换。关闭旧 Surface 并等待 `closed` 后，才能用原编辑器挂载新的 Surface。等待 `ready` 成功后再恢复焦点。

`ready` 被拒绝时清理可能尚未完成。需通过 `closed` 判断资源是否释放。退出应用时依次关闭 Surface、释放编辑器和图形后端。

## 编辑区差异

逻辑选区按节点和偏移定位。DOM 原生选区与 Canvas 光标使用各自的屏幕坐标。不要把 DOM 的测量结果用于 Canvas 布局。字号、字体覆盖与换行机会不同都可能改变屏幕位置。
