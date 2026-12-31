# `@soeditor/link`

为 DOM 和 Canvas 提供基于 `@lexical/link` 的链接、地址校验和链接编辑。

## 使用

```ts
import { configExtension } from "@lexical/extension";
import { createEditor } from "@soeditor/core";
import { attachCanvasSurface } from "@soeditor/surface-canvas";
import { CanvasSurfaceExtension } from "@soeditor/surface-canvas/extension";
import {
  LinkExtension,
  TOGGLE_LINK_COMMAND,
  UPDATE_LINK_COMMAND,
  UNWRAP_LINK_COMMAND,
} from "@soeditor/link";
import "@soeditor/link/styles.css";

const editor = createEditor({
  namespace: "link-example",
  extensions: [
    CanvasSurfaceExtension,
    configExtension(LinkExtension, {
      visualTheme: { color: "#0066cc" },
      validateUrl: (url) => /^https?:\/\//i.test(url),
      attributes: { target: "_blank", rel: "noopener noreferrer" },
    }),
  ],
});
```

## 能力与边界

| 能力                               | 状态   | 说明                                                                                                                             |
| ---------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `LinkNode` / `TOGGLE_LINK_COMMAND` | 支持   | 复用官方 `@lexical/link`，包根重导出节点、`$createLinkNode`、`$isLinkNode`、`$toggleLink` 与序列化类型                           |
| 受控属性更新与无损拆包             | 支持   | 提供 `UPDATE_LINK_COMMAND`、`UNWRAP_LINK_COMMAND` 与 `$getLinkSnapshot` / `linkSnapshotsEqual`                                   |
| URL 校验与默认属性                 | 支持   | `LinkConfig.validateUrl` 与 `attributes` 透传至官方扩展并由 `UPDATE_LINK_COMMAND` 共同执行                                       |
| Canvas inline projection           | 支持   | `editing: "text"` 保留真实 inline children 与 source mapping，不压成原子节点                                                     |
| Canvas 瞬态悬停/按压反馈           | 支持   | 通过 `contentTransientStyle` + `transientScope: "owner"` + `contentChromeGeometry: "tight"` 绘制背景 chrome，零 SkParagraph 重建 |
| DOM Surface                        | 支持   | 官方 `<a>` 语义 + 稳定 class；显式导入 `@soeditor/link/styles.css`                                                               |
| `AutoLinkNode`                     | 不支持 | 未注册也无 Canvas adapter，不从包根导出                                                                                          |
| Canvas 导航 / 可访问 DOM           | 不支持 | Canvas 不调用 `window.open`、不生成 anchor；需要真实导航与辅助技术语义时使用 DOM                                                 |

静态呈现只取 DOM 与 SkParagraph 的交集：正文和下划线同色（`visualTheme.color`），下划线固定为连续 `solid underline`。DOM 用 `text-decoration-thickness: from-font`、`text-underline-position: from-font`、`text-decoration-skip-ink: none`；Canvas 固定 `textDecorationThickness: 1`。悬停/按压背景 chrome（`hoverSurface` / `pressedSurface`）由 DOM 与 Canvas 共用同一份 Canvas-safe 颜色 token；DOM 的 `hoverColor`、`pressedColor`、`focusSurface` 与 `focusRing` 为原生 anchor 瞬态反馈。

## 配置

```ts
interface LinkConfig {
  readonly visualTheme?: Partial<LinkVisualTheme>;
  readonly validateUrl?: (url: string) => boolean;
  readonly attributes?: LinkAttributes;
}
```

`visualTheme` 支持局部覆写，在 Extension `init` 阶段严格校验 plain-object shape（拒绝未知键、accessor 与自定义原型）并冻结。`color`、`hoverSurface`、`pressedSurface` 会进入 Canvas，受 `normalizeCanvasColorToken` 约束；其余 DOM-only token 接受普通 CSS 值。Extension 将主题编译为 editor root 的 `--soeditor-link-*` inline 变量，并在 root 切换或 cleanup 时恢复宿主原值。

## 公共入口

- `@soeditor/link`：导出 `LinkExtension`、`LinkConfig`、`LinkVisualTheme`、`LinkVisualThemeInput`、`DEFAULT_LINK_VISUAL_THEME`、`linkVisualThemeToDomCssVariables`、`$getLinkSnapshot`、`linkSnapshotsEqual`、`LinkSnapshot`、`UPDATE_LINK_COMMAND`、`UNWRAP_LINK_COMMAND`、`UpdateLinkPayload`、`UnwrapLinkPayload`，以及官方 `LinkNode`、`$createLinkNode`、`$isLinkNode`、`$toggleLink`、`TOGGLE_LINK_COMMAND`、`LinkAttributes`、`SerializedLinkNode`。
- `@soeditor/link/styles.css`：显式导入的 DOM 样式。

## 验证

```bash
pnpm --filter @soeditor/link typecheck
pnpm --filter @soeditor/link test
pnpm --filter @soeditor/link build
```
