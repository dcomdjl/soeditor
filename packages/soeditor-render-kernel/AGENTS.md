# `@soeditor/render-kernel` 开发规范

- 本包只拥有 Surface-neutral、backend-neutral 的 render contracts/algorithms。
- 禁止依赖 Lexical live runtime、DOM、Surface runtime、产品 package 或 backend-native handle。
- source identity 必须 opaque；不得解释 Lexical node key、Page/Table/Metadata 语义。
- pipeline 依赖保持单向：compile/prepare 输入 -> layout -> fragmentation/composition -> scene -> display-list。
- selection/input/IME 只能查询 accepted artifact，不得成为本包 layout 依赖。
- shared inline-owner pointer reducer 只消费冻结的产品 policy 与 Surface-proven semantic hit receipt；
  不读取 DOM、viewport、live Lexical selection 或产品 node type。Canvas 可在 accepted layout hit 上调用，
  DOM 只从根入口调用同一纯函数。
- 新增 public API 必须有 production adopter；禁止把 internal algorithm 直接暴露给产品调用。
- `CanvasChromeStyle.textLineMarks` 属于 foreground 纯绘制层多线原语（编译为批量水平 `fill` 矩形并自动纳入 paint bounds），不得参与 SkParagraph shaping、换行或触发段落重建。
