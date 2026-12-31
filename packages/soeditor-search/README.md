# `@soeditor/search`

在 DOM 和 Canvas 上查找、高亮与替换 Lexical 正文。支持普通匹配、大小写、整词和正则。

## 使用

```ts
import { createEditor } from "@soeditor/core";
import { getSearchOutput, SearchExtension } from "@soeditor/search";

const editor = createEditor({ extensions: [SearchExtension] });
const search = getSearchOutput(editor);

search.setQuery("关键字", {
  matchCase: false,
  wholeWord: true,
  useRegex: false,
});
console.log(search.getSnapshot().matches.length);

search.next();
search.previous();
search.activate(3);
search.replaceNext("新内容");
search.replaceAll("新内容");
search.clear();
```

`next()`、`previous()` 与 `activate()` 默认把当前命中写成标准 Lexical `RangeSelection`，并默认
首尾循环。可通过 `{ select: false }` 只切换 active highlight，或通过 `{ wrap: false }` 禁止循环。

写入 selection 或正文的方法须从 Lexical read/update/commit listener 之外同步调用，不能在
订阅回调中排队写文档；无法同步执行时会明确拒绝，返回后不会出现延迟 mutation。
`setQuery()` 的 query 与 options 未变时保留当前 snapshot 和 active index；显式重新检索使用
`refresh()`。`replaceNext()` 从替换后的实际 caret 选择下一项，并尊重订阅者随后选择的新 active match。

```ts
const unsubscribe = search.subscribe(() => {
  const { activeIndex, matches, truncated } = search.getSnapshot();
  renderCounter(activeIndex, matches.length, truncated);
});
```

editor dispose 后 controller（包括 `getSnapshot()`）拒绝继续使用；已取得的 `unsubscribe` 仍可
安全重复调用。Search 的 production dependency 包含 Lexical Extension、公开事务恢复工具 `@lexical/utils` 与 Canvas authoring SPI，
Core/DOM/Testing 仅用于宿主示例和验证。

`maxMatches` 是防止超大文档产生无界瞬时结果的预算，默认 `2000`，可在 Extension 配置中修改。
当结果被截断时，宿主应禁用 `replaceAll()`；该 API 只替换当前 snapshot 中经过 stale guard 的
range，不猜测被预算省略的正文。

## 匹配与替换边界

- 搜索匹配同一逻辑块内的真实 TextNode，可以跨格式或链接分片。段落、显式换行和无正文来源的原子展示是匹配边界。
- 无效或产生零长度匹配的正则通过快照的 `error` 返回。正则替换可使用 `$&`、`$1`–`$99` 与 `$<name>`。
- 替换遵守只读权限，token/segmented 节点只接受整节点替换。命中超出预算时应禁用全部替换。`maxMatches` 限制命中数量，正则执行时间仍取决于 JavaScript 引擎。
- 查询、高亮和当前命中是临时状态。替换通过 Lexical 事务写入正文并参与撤销。宿主负责全局快捷键和面板挂载。

## Surface 支持

| 能力                              | DOM                               | Canvas                                              |
| --------------------------------- | --------------------------------- | --------------------------------------------------- |
| literal / case / whole-word match | 支持                              | 支持                                                |
| regular-expression match          | 支持                              | 支持                                                |
| all/current highlight             | Custom Highlight；矩形层降级      | Canvas Surface transient logical-range display list |
| next/previous + Lexical selection | 支持                              | 支持                                                |
| replace next / all                | 同一 Lexical transaction          | 同一 Lexical transaction                            |
| browser/AT native find semantics  | 未声明                            | 不适用                                              |
| current match scroll/reveal       | 浏览器 selection 行为，不单独承诺 | 暂未提供通用 Canvas Surface API                     |

Canvas 正文不生成逐节点可访问 DOM；需要浏览器查找、原生 selection 或辅助技术语义时，应使用
DOM Surface。

## 验证

```bash
pnpm --filter @soeditor/search typecheck
pnpm --filter @soeditor/search test
pnpm --filter @soeditor/search build
pnpm --filter @soeditor/search test:browser
```

## 可选默认 DOM 面板

```ts
import { mountSearchPanel } from "@soeditor/search/ui/dom";
import "@soeditor/search/ui/styles.css";

const cleanup = mountSearchPanel({
  search: getSearchOutput(editor),
  editor,
  container: searchPanelContainer, // 宿主容器，位于编辑 root 外
  onClose: () => getSearchOutput(editor).clear(),
});
// 卸载仅释放视图；不清空查询、不销毁 editor。
cleanup();
```

面板进入时聚焦查找输入，Enter/Shift+Enter 导航，Escape 关闭并恢复仍连接的原焦点；普通 Tab
顺序不设焦点陷阱。容器迁移/全屏切换由宿主 cleanup 后重挂载。readonly 保留查找并禁用替换。
自定义视图可复用相同的 SearchOutput。

自定义外部 UI 调用导航和替换时可传 `{ preserveDOMFocus: true }`，使同一次正式事务更新逻辑
selection 而保留控件原生焦点。该选项默认 false，原有调用兼容；replaceAll 与 selectCurrent
也接受该可选参数。宿主可在容器上覆盖[默认样式](./src/ui/styles.css)中的 CSS 变量。

```css
.my-search-host {
  --search-ui-accent: #0369a1;
  --search-ui-spacing: 0.375rem;
}
```

## 替换与领域输入策略

替换通过 Lexical `CONTROLLED_TEXT_INSERTION_COMMAND`，先让产品的高优先级输入策略验证，再由
Search 本次操作的低优先级插入 handler 执行并取得明确回执。无需安装 RichText 也可替换普通文本。
命令被消费不等于成功：只读、非法数值，或其他高优先级 handler 自行改写而未进入 Search handler，
都按拒绝处理；不把不受本次操作确认的改写报告成成功。

全部替换在同一事务中按逆文档顺序执行，每项验证都读取前面已产生的候选值。任何一项拒绝时，
使用固定版本 `@lexical/utils` 的公开 `$restoreEditorState` 恢复整批正文及 selection；拒绝分支
标记为 history/协同跳过，返回 `replacedCount: 0`，保留既有 undo/redo。成功分支不带这些回滚标记，
仍是一个 history step，并正常同步协同文档。恢复会产生等价的新 EditorState 和一次 update 通知，
订阅者只看到恢复后的状态，不承诺拒绝时对象引用保持不变。该依赖用于公开回滚，不访问 Lexical 私有字段。
