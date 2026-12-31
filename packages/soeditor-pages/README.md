# `@soeditor/pages`

为 Lexical 文档添加分节、纸张与边距、页眉页脚、分栏和页码。Canvas 按纸张尺寸生成物理页，DOM 显示连续纸面。

## 使用

在工作区应用中装配 `PagesExtension`，加载样式并创建一个逻辑节。

```ts
import { createEditor } from "@soeditor/core";
import {
  $createPageFieldNode,
  $createPageSectionNode,
  $getPageFooter,
  $getPageHeader,
  PagesExtension,
} from "@soeditor/pages";
import { $createParagraphNode, $createTextNode, $getRoot } from "lexical";
import "@soeditor/pages/styles.css";

const editor = createEditor({ extensions: [PagesExtension] });

editor.update(
  () => {
    const section = $createPageSectionNode({ format: { size: "A4" } });
    section
      .getFirstChildOrThrow()
      .replace($createParagraphNode().append($createTextNode("Body")));
    $getPageHeader(section)
      .getFirstChildOrThrow()
      .replace($createParagraphNode().append($createTextNode("Title")));
    $getPageFooter(section)
      .getFirstChildOrThrow()
      .replace(
        $createParagraphNode().append(
          $createPageFieldNode({ kind: "page-number" }),
        ),
      );
    $getRoot().clear().append(section);
  },
  { discrete: true },
);
```

把这个 editor 交给 [DOM Surface](../../README.md#最小-dom-接入)。需要物理分页时，在创建 editor 时同时加入 `CanvasSurfaceExtension`，并按 [Canvas 挂载指南](../soeditor-surface-canvas/README.md#attach) 加载 WASM 和字体。使用 `configExtension(PagesExtension, options)` 配置编辑权限、文案和纸张外观。

## 编辑与分页

| 功能               | 用法                                                                                               |
| ------------------ | -------------------------------------------------------------------------------------------------- |
| 修改纸张和边距     | `UPDATE_PAGE_FORMAT_COMMAND`。新建节时传 `format`                                                  |
| 插入或合并节       | 在正文中使用 `INSERT_SECTION_BREAK_COMMAND` 或 `MERGE_PAGE_SECTION_COMMAND`                        |
| 插入分页符或空白页 | 在正文中使用 `INSERT_PAGE_BREAK_COMMAND` 或 `INSERT_BLANK_PAGE_COMMAND`。Ctrl/Cmd+Enter 插入分页符 |
| 多栏正文           | 新建节时传 `columns: { count: 2, gap: 24 }`，或调用 `UPDATE_PAGE_COLUMNS_COMMAND`                  |
| 奇偶起始页         | `sectionStart` 支持 `next`、`odd`、`even`                                                          |
| 控制段落断页       | 调用 `$setBlockPaginationPolicy(paragraph, options)` 或派发 `SET_BLOCK_PAGINATION_POLICY_COMMAND`  |

多栏支持 1–12 个等宽栏。栏间距以 CSS px 表示，须给每栏留出正宽度。普通断点续到下一栏，显式分页符和 `breakBefore` 开启下一物理页。页眉页脚使用整页正文区域宽度。

段落策略包括 `breakBefore`、`keepTogether`、`keepWithNext`、`orphanLines`、`widowLines`。设置时整项替换，省略的字段恢复默认值。孤行和寡行默认均为 1；无法满足的约束会产生分页诊断。

第一节从第一张物理页开始。后续节的奇偶性不匹配时，Canvas 会插入派生空白页并计入页数。DOM 保留节的起始规则。

Canvas 正式输出会检查分页诊断。仅放宽孤行、避免分页、最小单元或保持约束的警告不影响输出。
页码容量不足会标记 `degraded`，行、页眉页脚或表格内容溢出等标记 `incomplete`。
后两种情况可以继续预览和修订，修复后才能交给正式输出后端。

## 页眉、页脚与页码

- 默认编辑正文。双击页眉或页脚进入该区域，Esc 返回先前的正文位置。也可派发 `EDIT_PAGE_REGION_COMMAND`（`{ sectionKey, kind, templateId? }`）和 `EXIT_PAGE_REGION_COMMAND`。编辑权限由 `PagesConfig.editingPolicy` 控制。
- 用 `$getPageHeader()`、`$getPageFooter()` 读取默认区域，或用 `$getPageTemplateHeader()`、`$getPageTemplateFooter()` 读取 `default`、`first`、`even` 变体。开启 `differentFirstPage` 或 `differentOddEven` 使用相应变体。停用后内容仍保留。用 `$getPageStoryAddress()` 查询节点所在区域。
- 用 `SET_PAGE_REGION_LINK_COMMAND` 设置当前区域是否链接上一节。解除链接时复制上游内容，随后可独立编辑。Canvas 按实际使用的变体扩大页眉页脚预留区，空间不足时报告溢出。
- 用 `INSERT_PAGE_FIELD_COMMAND` 在页眉页脚插入页码字段。`kind` 支持 `page-number`、`total-pages`、`section-page-number`、`section-total-pages`。`reservedDigits` 默认 4，范围 1–12。`alignment` 支持 `start`、`center`、`end`。容量不足时产生 `PAGE_FIELD_CAPACITY`。
- 用 `UPDATE_PAGE_NUMBERING_COMMAND` 配置续编或重编、起始值和数字格式。Canvas 求出实际页码，DOM 显示字段标签，文档保存字段表达式。

## 读取布局与调整外观

```ts
import {
  getPagesLayoutSummary,
  registerPagesLayoutSummaryListener,
} from "@soeditor/pages";

const current = getPagesLayoutSummary(editor);
const unsubscribe = registerPagesLayoutSummaryListener(editor, (summary) => {
  console.log(summary?.pageCount ?? 0);
});
```

在宿主卸载时调用 `unsubscribe()`。摘要只反映 Canvas 最近一次成功绘制的分页结果。DOM、连续流及 Surface 关闭后返回 `null`。`getPagesSectionRegionMetrics(editor, sectionKey)` 只读取指定节的页眉页脚内容高度，单位为未缩放 CSS px。`pageCount` 统计物理页，`paginationStats` 统计分页区域，多栏时两者可能不同。

`PagesConfig.visualTheme` 可配置纸张、阴影、页边框和编辑提示，`labels` 可覆盖文案。页间距用 `pageGap` 配置。裁剪角标默认开启，用 `showCropMarks: false` 关闭。Canvas 原始截图含已绘制的角标。

## 支持范围与持久化

|                | DOM                                | Canvas                       |
| -------------- | ---------------------------------- | ---------------------------- |
| 正文和页眉页脚 | 连续编辑，支持页眉页脚区域切换     | 物理分页、逐页重复页眉页脚   |
| 分栏           | CSS 等宽多栏                       | 基于栏宽排版并跨栏、跨页续排 |
| 分页符和页码   | 分页符标记、打印分页样式与页码标签 | 实际断页、页码求值和布局摘要 |

Root 一旦包含 `PageSectionNode`，普通子节点必须全部为逻辑节。没有逻辑节时保持连续流。纸张、边距、分栏、页眉页脚内容、分页符和页码表达式随 Lexical JSON、历史与协同保存。物理页、页码计算结果、缩放和可见页集合由 Surface 派生。文档仅接受当前页面配置与 `default`、`first`、`even` 变体协议。

当前仅支持等宽栏。显式分栏符、栏线、脚注和尾注不在支持范围内。系统输入法、浏览器打印、辅助技术和大文档性能需在目标环境验证。

## 公共入口

| 入口                          | 用途                                                     |
| ----------------------------- | -------------------------------------------------------- |
| `@soeditor/pages`             | `PagesExtension`、节点、命令、页面配置与布局读取         |
| `./styles.css`                | DOM 纸面与打印样式                                       |
| `./plugins/pages`             | `createPagesController(editor, options)`，供宿主 UI 使用 |
| `./ui/dom`、`./ui/styles.css` | `mountPagesHeaderFooterBar()` 和页眉页脚工具条样式       |

## 验证

```bash
pnpm --filter @soeditor/pages typecheck
pnpm --filter @soeditor/pages test
pnpm --filter @soeditor/pages test:browser
pnpm --filter @soeditor/pages build
```
