# `@soeditor/outline`

从 Lexical 标题生成文档大纲，提供导航、折叠、搜索和标题编辑。筛选、折叠和重命名草稿属于视图会话。

## 安装与 Extension 组装

```ts
import { createEditor } from "@soeditor/core";
import {
  createOutlineExtension,
  getOutlineOutput,
  OutlineExtension,
} from "@soeditor/outline";

const editor = createEditor({
  extensions: [OutlineExtension],
});

const outline = getOutlineOutput(editor);
const unsubscribe = outline.subscribe(() => {
  const snapshot = outline.getSnapshot();
  console.log(snapshot.totalCount, snapshot.activeKey, snapshot.diagnostics);
});

outline.navigateTo(outline.getSnapshot().entries[0]!.key);
outline.promoteHeading(outline.getSnapshot().entries[1]!.key, {
  includeSubtree: true,
});
outline.moveSectionByStep(outline.getSnapshot().entries[1]!.key, "up");
unsubscribe();
```

也可以通过 `createOutlineExtension(config)` 自定义最大条目预算、层级范围或附加自定义 `OutlineSource`：

```ts
const CustomOutlineExtension = createOutlineExtension({
  maxEntries: 1000,
  minLevel: 1,
  maxLevel: 4,
  includeEmptyHeadings: true,
  includeNestedHeadings: true,
});
```

## 使用无框架控制器（自定义 UI，如 React / Vue）

`@soeditor/outline/plugins/outline` 零 DOM、零框架依赖，可直接对接 React `useSyncExternalStore`、Vue 或任意 UI 框架（`apps/playground` 是真实 React 自定义视图接入参考）：

```ts
import {
  createOutlineController,
  type OutlineControllerState,
} from "@soeditor/outline/plugins/outline";

const controller = createOutlineController(editor, {
  activeTrackingMode: "hybrid",
  showNumbering: false,
  onNavigate({ key }) {
    revealHeadingInSurface(key);
  },
  onCopyHeadingLink({ slug }) {
    navigator.clipboard.writeText(`#${slug}`);
    return true;
  },
});

const unsubscribe = controller.subscribe(() => {
  const state: OutlineControllerState = controller.getState();
  renderCustomOutline(state.viewModel);
});
const unmount = controller.mount();

controller.setFilterQuery("架构");
controller.toggleCollapsed(headingKey);
controller.beginRename(headingKey);
controller.updateRenameDraft("新标题");
controller.commitRename({ preserveDOMFocus: true });

unmount();
unsubscribe();
controller.dispose();
```

控制器遵循 `create（无副作用） -> mount() -> cleanup -> 可重挂 / dispose()`：`getState()` 无语义变化时保持引用稳定，`dispose()` 幂等终止。

## 使用原生 DOM 默认视图

导入独立 CSS 后使用 `mountOutlineView` 挂载：

```ts
import { mountOutlineView } from "@soeditor/outline/ui/dom";
import "@soeditor/outline/ui/styles.css";

const handle = mountOutlineView({
  editor,
  container: document.querySelector<HTMLElement>("#outline-panel")!,
  preserveDOMFocusOnNavigate: true,
  onClose() {
    panelEl.hidden = true;
  },
});

handle.dispose();
```

也可传入外部 `controller` 独立组合所有权（`handle.dispose()` 不会销毁外部传入的 `controller`）：

```ts
const controller = createOutlineController(editor);
const unmountController = controller.mount();
const view = mountOutlineView({ controller, container });

view.dispose();
unmountController();
controller.dispose();
```

## 样式定制

默认样式位于 `@soeditor/outline/ui/styles.css`，全部限定在 `.soeditor-outline-*` 命名空间下，可通过 CSS 变量覆盖：

```css
.soeditor-outline-ui {
  --soeditor-outline-bg: #ffffff;
  --soeditor-outline-surface: #f8f9fa;
  --soeditor-outline-fg: #202124;
  --soeditor-outline-muted: #5f6368;
  --soeditor-outline-border: #dadce0;
  --soeditor-outline-accent: #1a73e8;
  --soeditor-outline-accent-soft: #e8f0fe;
  --soeditor-outline-hover: #f1f3f4;
  --soeditor-outline-danger: #d93025;
  --soeditor-outline-warning: #b06000;
  --soeditor-outline-mark-bg: #fef08a;
  --soeditor-outline-indent-step: 14px;
  --soeditor-outline-z-index: 40;
}
```

## 公共入口速查

| 入口                                | 职责                                                                                                                                    |
| :---------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------- |
| `@soeditor/outline`                 | `OutlineExtension`、`createOutlineExtension`、`getOutlineOutput`、正式 Lexical Commands、开放 `OutlineSource` 协议、快照与树/章节纯函数 |
| `@soeditor/outline/plugins/outline` | 无框架控制器 `createOutlineController`、`buildOutlineViewModel`、`DEFAULT_OUTLINE_LABELS` 及状态/视图模型类型                           |
| `@soeditor/outline/ui/dom`          | 原生 DOM 默认视图 `mountOutlineView` 与默认标签                                                                                         |
| `@soeditor/outline/ui/styles.css`   | 默认 DOM 视图样式与可覆盖 CSS tokens                                                                                                    |

## 能力与支持说明

- 根入口与 `./plugins/outline`：框架无关、无 DOM 依赖，已在 Node 与严格 TypeScript 消费者环境验证。
- 原生 DOM 默认视图 `./ui/dom`：已在 happy-dom 单测与 Playwright Chromium 真实浏览器测试中验证。

## 验证

```bash
pnpm --filter @soeditor/outline typecheck
pnpm --filter @soeditor/outline test
pnpm --filter @soeditor/outline build
pnpm --filter @soeditor/outline test:browser
pnpm check:workspace
```
