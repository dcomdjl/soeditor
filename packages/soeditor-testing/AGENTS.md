# `@soeditor/testing` 开发规范

- 本包是跨 Core / Surface / Render Kernel / backend 的测试装配与 fixture 唯一 owner。
- production package 不得依赖本包。
- 允许依赖运行时基础设施包，但不得反向成为任何 production runtime 的依赖。
- 通用 editor fixture 与 Canvas/DOM parity helper 应在这里组合，不把测试便利 API 反向塞回 `@soeditor/core`。
