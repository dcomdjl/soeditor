# `@soeditor/toolbar`

为选区操作提供悬浮工具栏。宿主决定显示条件、操作和锚点。工具栏负责定位、键盘与焦点管理。

根入口提供 `ToolbarRect`。从 `@soeditor/toolbar/ui/dom` 导入 `mountToolbar`、`runToolbarAction` 和 `focusToolbarControl`。可选样式为 `@soeditor/toolbar/styles.css`。

## 原生 DOM

```ts
import { mountToolbar } from "@soeditor/toolbar/ui/dom";

overlayRoot.append(toolbarElement);
const removeInteraction = mountToolbar({
  element: toolbarElement,
  container: surfaceContainer,
  arrowElement, // 可选；必须属于 toolbarElement
  getAnchorRect: () => controller.getAnchorRect(),
  onClose: () => {
    controller.close();
    surface.focus();
  },
});
// 卸载：先释放交互，再移除视图，最后释放领域控制器。
removeInteraction();
toolbarElement.remove();
```

元素必须已连接且属于同一 document。同一工具栏禁止重复挂载；cleanup 幂等并允许重新挂载。
默认 gap 为 12 CSS px，默认优先显示在锚点上方并居中。宿主可设 `preferredSide: "bottom"` 或 `preferredAlignment: "end"`；默认空间不足时自动翻转，`allowFlip: false` 则保持指定侧并限制在视口内。锚点为 null 时隐藏；有效几何恢复时重新定位。
Alt+F10 从所属容器进入工具栏；左右方向键、Home/End 导航可用按钮；Escape 调用宿主 `onClose`。
按钮鼠标操作保留原生编辑焦点；Enter/Space 使用原生按钮行为。

同步命令通过 `runToolbarAction(toolbar, action)` 保留当前工具栏控件焦点。打开新输入面板时使用
`{ restoreFocus: false }`；需要等待工具栏重新显示后聚焦其控件时调用 `focusToolbarControl(toolbar, target)`。
该 helper 只接受已挂载的工具栏；外部点击或焦点转移会取消原焦点恢复。
用户已聚焦工具栏内另一个控件时，排队的旧焦点请求也不会抢回焦点。

## 样式与验证

公开 token：`--soeditor-toolbar-background`、`foreground`、`border`、`hover`、`hover-foreground`、
`focus`、`z-index`、`shadow`（后七项均带相同 `--soeditor-toolbar-` 前缀）。默认值及宿主主题 fallback
见 [styles.css](./src/presentation/styles.css)。样式可在工具栏或 portal 祖先上覆盖。

示例见[选区格式工具栏](../soeditor-text-format/README.md)。
