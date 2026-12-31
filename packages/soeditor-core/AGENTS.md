# `@soeditor/core` 开发规范

`@soeditor/core` 是 **Lexical runtime bridge + Surface lifecycle microkernel**。

## 唯一职责

- 创建并装配 Lexical editor。
- 持有 editor 生命周期与异常安全 dispose bridge。
- 持有单 Surface lease/ownership。
- 持有 Surface-neutral composition source。
- 提供 Surface lifecycle / failure / ownership primitive。
- 提供必须直接操作 Lexical selection/node point 的极小编辑桥。

Lexical 仍然是正文、selection、history、command、node model 的唯一真相。

## 明确不属于 Core

- Canvas projection/layout/fragmentation/composition/scene/display-list。
- Canvas paint、input、IME、selection mapping、viewport、overlay。
- DOM root runtime、DOM caret/selection compatibility runtime。
- CanvasKit / SkParagraph native resource lifecycle。
- 产品语义：Pages、Table、Metadata、List、Link 等。
- 测试 fixture、parity harness、deterministic graphics provider。

对应 owner：

```text
@soeditor/render-kernel   backend/surface-neutral render model + algorithms
@soeditor/surface-canvas Canvas runtime + Canvas authoring SPI
@soeditor/surface-dom    DOM runtime + DOM authoring SPI
@soeditor/canvaskit      CanvasKit/SkParagraph backend
@soeditor/testing        cross-runtime test fixtures/parity
```

## 公共入口

Core 只允许两个 package entry：

```text
@soeditor/core
@soeditor/core/surface
```

禁止恢复：

```text
@soeditor/core/extension
@soeditor/core/testing
```

Canvas authoring contract 必须从 `@soeditor/surface-canvas/extension` 获取；DOM authoring contract
必须从 `@soeditor/surface-dom/extension` 获取；测试统一从 `@soeditor/testing` 或 Surface 自身 testing
subpath 获取。

## 依赖方向

- Core 不得依赖任何产品 package。
- Core 不得 deep import Surface runtime。
- Surface runtime 只能通过 `@soeditor/core/surface` 获取 lifecycle primitive。
- Render Kernel 不得依赖 Core、Lexical live runtime、DOM、Surface 或产品包。
- 禁止为了迁移保留 forwarding seam、legacy subpath、v2 wrapper 或第二 runtime。

## 目录约束

Core production 只允许以下责任层：

```text
src/
  index.ts
  surface.ts
  editor/
  surface/
```

若出现 `src/canvas`、`src/dom`、Canvas-specific extension、testing runtime 或 render/layout/paint
目录，视为 ownership 回退。

## 变更准入

只有满足以下全部条件的能力才可以进入 Core：

1. 与具体产品语义无关；
2. 与具体 Surface 实现无关；
3. 无法由 Lexical Extension、Surface package 或 Render Kernel 正确承载；
4. 是 editor/Surface 生命周期不可缺少的最小 primitive；
5. 不建立第二份 document、selection、history、accepted presentation 或 layout state。

## 验证

```bash
pnpm --filter @soeditor/core typecheck
pnpm --filter @soeditor/core test
pnpm --filter @soeditor/core build
pnpm check:workspace
```

最终验收以仓库 architecture/package-artifact guards 为准，不以兼容旧入口为目标。
