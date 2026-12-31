# `@soeditor/text-format`

为连续的 Lexical 选区提供文本格式命令和悬浮工具栏，支持跨节点、跨段落和反向选区。

## 编辑能力

```ts
import { createEditor } from "@soeditor/core";
import {
  TextFormatExtension,
  $getTextFormatSnapshot,
  toggleTextFormat,
} from "@soeditor/text-format";

const editor = createEditor({ extensions: [TextFormatExtension] });
const formats = editor.read("latest", $getTextFormatSnapshot);
toggleTextFormat(editor, "bold");
```

TextFormatExtension 依赖官方 RichTextExtension，不新增节点或序列化字段。自定义 editor 装配还需
安装 Core 的 SurfaceBridgeExtension，供交互读取 Surface composition source；UI 可独立卸载。
加粗、斜体、下划线均返回 `off / on / mixed`。混合状态点击统一开启，全开状态点击统一关闭，
通过 SET_TEXT_FORMAT_COMMAND 保留其他格式及产品命令保护。每次动作是独立撤销步骤。
永久工具栏可使用折叠光标的输入格式；浮动工具栏只显示有选中文本的非折叠 RangeSelection。

## 选区工具栏

默认 DOM 工具栏使用中文。传入 `locale: "en"` 可使用英文标签。

`@soeditor/text-format/plugins/selection-toolbar` 提供 createTextFormatToolbarController：
getSnapshot、subscribe、mount/unmount、getAnchorRect、commit、close、dispose。
快照还提供 actions，控制器通过 runAction(id, sessionId) 执行注册的宿主工具。
mount 的 canFormatSelection 在 Lexical read/update 内执行，可注入产品公开准入函数；
它只提前禁用 UI，不代替正式命令保护。commit(format, sessionId) 返回 committed，或 rejected
及 stale-selection、unavailable、command-rejected 原因。先移除 UI，再 unmount 和 dispose。

```ts
import { createTextFormatToolbarController } from "@soeditor/text-format/plugins/selection-toolbar";
import { mountTextFormatToolbarDOM } from "@soeditor/text-format/ui/dom";
import "@soeditor/text-format/ui/styles.css";

const controller = createTextFormatToolbarController(editor);
const unmount = controller.mount({ container, surfaceMode: "dom" });
const removeUI = mountTextFormatToolbarDOM({
  controller,
  container,
  overlayRoot,
  onFocusEditor: () => surface.focus(),
});
// 宿主卸载时：removeUI(); unmount(); controller.dispose();
```

自定义视图使用 [Toolbar](../soeditor-toolbar/README.md) 管理定位和键盘焦点。

## 追加宿主动作

TextFormatExtension 持有 editor 生命周期内的临时动作注册表，其他插件和组件可以通过正式命令
追加选区工具。注册表不写入 EditorState，不引入产品正文、业务数据或框架依赖。
同一 editor 的多个工具栏和 Surface 重挂载共用动作列表，默认 B/I/U 顺序保持，动作按注册顺序追加。

```ts
import {
  registerTextFormatToolbarAction,
  type TextFormatToolbarAction,
} from "@soeditor/text-format";

const action: TextFormatToolbarAction = {
  id: "host-inspect-selection",
  label: "检查选区",
  icon: "✎",
  allowReadonly: true,
  focus: "handoff",
  // 当前 Lexical read/update 内执行，必须是同步纯读。
  isEnabled: () => canInspectCurrentSelection(),
  // 验证最新选区后，在 Lexical context 外同步执行。
  execute: (editor) => openHostSelectionPanel(editor),
};
const removeAction = registerTextFormatToolbarAction(editor, action);
// 插件或组件卸载：removeAction();
```

底层命令为 `REGISTER_TEXT_FORMAT_TOOLBAR_ACTION_COMMAND`，payload `{ action }`，以及
`REMOVE_TEXT_FORMAT_TOOLBAR_ACTION_COMMAND`，payload `{ id, owner: action }`。重复 ID 拒绝注册；
删除必须持有原注册对象，旧 cleanup 不能删除同 ID 的后来注册。helper 返回幂等 cleanup，
无对应 Extension、非法配置或重复 ID 时抛错。editor dispose 清空动作与回调，移除命令和订阅。

快照的 `actions` 只包含 `{ id, label, icon?, enabled, focus }`，不把执行回调交给 UI。
默认 DOM UI 自动渲染贡献项。动作运行前
重新检查当前选区、会话、注册版本、composition、激活状态和 `isEnabled`；旧会话、卸载或移除动作
均拒绝，不执行回调。`allowReadonly` 默认 false；审阅工具可显式 true，不受格式命令的产品准入
规则限制。执行回调返回 boolean，成功结果为 `{ status: "executed", focus }`。

执行回调不得异步保存旧选区；异步业务由宿主先建立自己的有效目标后处理。`runAction` 只用于
Lexical context 外，read/update 内调用会报错，commit observer 内调用拒绝且不排队执行。
注册与移除自身不建立 history，正文动作的 transaction 和 history 由其正式协议负责。

普通格式和 `focus: "preserve"` 动作保留所属按钮键盘焦点。打开宿主输入面板的动作使用
`focus: "handoff"`；自定义 UI 调用 `runToolbarAction(element, action, { restoreFocus: false })`，
使动作有意移到新输入框的焦点不被旧按钮抢回。默认 DOM UI 根据 action 的 focus 自动选择。

鼠标操作保持选区；Alt+F10 进入可见工具栏，方向键、Home 和 End 导航（包含追加动作），Enter/Space 执行，
Escape 关闭并返回编辑器。外部点击不抢焦点。DOM/Canvas composition 期间隐藏并拒绝提交。

## 几何与样式

DOM 从正式 Lexical points 创建 DOM Range；Canvas 消费公开 RESOLVE_CANVAS_SELECTION_RECTS_COMMAND
的 Accepted SkParagraph 几何，不测量 Canvas 文字。靠近 focus 的可见片段为锚点，空间不足时翻转/移位。
无几何时隐藏；打开期间一个可清理动画帧跟随 Accepted 布局、滚动、缩放，几何不变时不重复定位。
默认 UI 的变量为 `--text-format-ui-background / foreground / border / muted / accent / error / z-index`，
默认值见 [styles.css](./src/ui/styles.css)。

## 验证

```bash
pnpm --filter @soeditor/text-format typecheck
pnpm --filter @soeditor/text-format test
pnpm --filter @soeditor/text-format build
```
