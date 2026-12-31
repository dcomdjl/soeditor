# 扩展入口

用 Lexical Extension 注册节点、命令或文本行为。通过 `createEditor({ extensions })` 在创建时装配。自定义节点需要自行定义序列化和编辑行为。

| 任务                        | 入口                                 |
| --------------------------- | ------------------------------------ |
| 创建编辑器、观察编辑区状态  | `@soeditor/core`                     |
| DOM 行内光标与附加展示      | `@soeditor/surface-dom/extension`    |
| Canvas 节点投影、编排与浮层 | `@soeditor/surface-canvas/extension` |
| 实现新的 Surface            | `@soeditor/core/surface`             |

新增节点时，先验证 Lexical 读写，再分别检查 DOM 和 Canvas 的输入、选区和释放。Canvas 默认拒绝未支持的投影。扩展只描述自己的显示结构，布局与文字测量交给渲染内核和图形后端。

[扩展编译示例](../tests/fixtures/public-extension-api-consumer.ts)展示了应用可导入的类型和禁止使用的内部类型。仅使用包导出入口。预览阶段扩展接口可能调整。
