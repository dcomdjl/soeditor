# `@soeditor/core`

Core 装配 Lexical editor，并管理编辑器与 Surface 的生命周期。正文、逻辑选区、命令和历史由 Lexical 管理。

## 应用接入

用 `createEditor()` 创建原生 Lexical editor。默认装配包含富文本和撤销历史，可通过 `extensions` 加入产品扩展。挂载与卸载见 [最小 DOM 接入](../../README.md#最小-dom-接入) 和 [Canvas 接入](../soeditor-surface-canvas/README.md#attach)。

需要自行选择富文本或历史策略的宿主，可以用 Lexical 的 `buildEditorFromExtensions()` 组合 `SurfaceBridgeExtension`。

## 公共入口

| 入口                     | 用途                                                 |
| ------------------------ | ---------------------------------------------------- |
| `@soeditor/core`         | 创建 editor，观察 Surface 与输入法组合状态，转发焦点 |
| `@soeditor/core/surface` | Surface 实现使用的挂载、所有权、状态和失败处理接口   |

同一个 editor 同时只挂载一个 Surface。切换时先调用当前 Surface 的 `dispose()` 并等待 `closed`，再挂载下一种。应用结束编辑时最后调用 `editor.dispose()`。

`getEditorSurfaceSource(editor)` 同步发布会话快照。首次挂载前 `idle` 没有 `termination`。
挂载结束后的 `idle.termination` 包含 `sessionId`、`kind` 和 `reason`（`disposed` 或 `failed`）。
失败时还包含安全的 `diagnosticCode`。运行时完成终态清理后释放租约，订阅者可以在此时挂载下一会话。
`ready` 拒绝本身不保证清理完成。会话替换后，旧会话的 `closed` 不会释放新租约。

渲染、输入和扩展能力由各 Surface 与产品包提供，职责见 [架构规范](../../docs/architecture.md)。

## 验证

```bash
pnpm --filter @soeditor/core typecheck
pnpm --filter @soeditor/core test
pnpm --filter @soeditor/core build
```
