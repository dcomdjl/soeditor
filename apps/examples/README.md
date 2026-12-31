# 编辑器示例

[在线体验](https://dcomdjl.github.io/soeditor/?example=rich) · [English demo](https://dcomdjl.github.io/soeditor/?example=rich&lang=en)

在仓库根目录运行 `pnpm dev`。六个示例使用同一个 Vite 应用和公共工具栏。它们无需账号、后台服务或外部字体站点。

| 地址               | 从这里开始                                                                   |
| ------------------ | ---------------------------------------------------------------------------- |
| `/?example=table`  | [表格编辑、拖动缩放、重复表头和嵌套](./src/table.ts)                         |
| `/?example=pages`  | [分页、标尺、大纲、插图](./src/paged.ts)和[示例正文](./src/page-document.ts) |
| `/?example=rich`   | [富文本编辑器](./src/rich-text.ts)和[附加字体](./src/rich-fonts.ts)          |
| `/?example=dom`    | [创建编辑器与填入示例正文](./src/main.ts)，[挂载 DOM](./src/basic-dom.ts)    |
| `/?example=canvas` | [注册中文字体与挂载 Canvas](./src/basic-canvas.ts)                           |
| `/`                | [保留编辑器并切换 Surface](./src/surface-switch.ts)                          |

在表格、分页、双模式和富文本示例内，通过右上角的按钮切换编辑方式。顶部导航加载新的文档。点击语言按钮会保留当前文档和历史，地址中的 `lang=en` 可用于分享英文界面。展开 JSON 可查看或复制当前 Lexical 文档内容。

表格示例展示一张跨页展位表。选中多格后可复制、剪切、填色或合并。嵌套创建为实验性能力。详见[表格接入](../../docs/table-editor.md)。

分页示例默认打开 Canvas，提供 A4 与 Letter 纸张。插入的本地图片只在本页有效。海岸插图由[项目内的 SVG](./src/coast.svg)提供。详见[分页接入](../../docs/paged-editor.md)。

富文本示例中，双击文字后可用浮动工具栏修改格式，或选中文字后点击链接按钮。示例仅允许不含账号密码的 HTTP 和 HTTPS 地址。查找框使用普通文本匹配，Enter 和 Shift+Enter 用于前后导航，Escape 关闭。

公开仓库的 `main` 分支通过完整验收后，GitHub Actions 会将同一份 `apps/examples/dist` 产物部署至 GitHub Pages。拉取请求只执行检查。

在根目录运行 `pnpm build` 后，可通过 HTTP 服务预览 `apps/examples/dist`。构建目录包含项目许可证 `LICENSE` 和第三方声明 `THIRD_PARTY_NOTICES.md`。浏览器依赖的许可汇总在 `browser-licenses.md`。

分发示例时请保留完整构建目录，包括 `NOTICE`、`third-party-lock.json` 和 `third-party/`。该目录收录 [CanvasKit 原生组件许可](../../third-party/canvaskit.txt)、[Noto Sans SC 许可](../../third-party/noto-sans-sc-OFL.txt)、[Noto Sans Symbols 2 许可](../../third-party/noto-sans-symbols-2-OFL.txt)和 [Roboto 许可](../../third-party/roboto-OFL.txt)。更新字体或 WASM 时核实来源、许可和文件摘要后再更新清单。
